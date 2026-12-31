# PulseBridge

**Clinical Intake & HL7 v2 / FHIR R4 Interoperability Service**

PulseBridge ingests heterogeneous healthcare payloads (**FHIR R4** JSON Bundles and **HL7 v2** pipe-delimited `ORU`/`ADT` messages), validates and normalizes them into a canonical relational model, evaluates LOINC vital-sign thresholds for `warning` and `critical` clinical alerts, and exposes a JWT-protected REST API and live Admin Console.

---

## AWS Production Architecture

![PulseBridge AWS Cloud-Native Architecture](docs/aws-architecture.svg)

| AWS Service | Role in PulseBridge | Local Dev / Repo Mapping |
| :--- | :--- | :--- |
| **API Gateway** | TLS termination, routing, and `/health` probes | [`src/app.ts`](src/app.ts) |
| **ECS Fargate (`awsvpc`)** | Serverless container hosting for `pulsebridge-api` | [`Dockerfile`](Dockerfile), [`infra/ecs/task-definition.json`](infra/ecs/task-definition.json) |
| **Amazon ECR** | Container image registry updated by GitHub Actions | [`.github/workflows/ci.yml`](.github/workflows/ci.yml) |
| **Amazon SNS** | Publishes `OBSERVATION_RECORDED` domain events | [`src/events/clinicalEventPublisher.ts`](src/events/clinicalEventPublisher.ts) |
| **Amazon SQS + DLQ** | Decoupled buffering & retry (`maxReceiveCount: 3`) | [`infra/localstack/init-aws.sh`](infra/localstack/init-aws.sh) |
| **AWS Lambda** | Batch-evaluates SQS observation events (`batchItemFailures`) | [`src/lambdas/alertProcessor.ts`](src/lambdas/alertProcessor.ts) |
| **Amazon RDS (PostgreSQL 16)** | Transactional persistence for patients, encounters, observations, alerts | [`db/schema.sql`](db/schema.sql) |
| **AWS Secrets Manager** | Injects `DATABASE_URL`, `JWT_SECRET`, and admin credentials | [`infra/ecs/task-definition.json`](infra/ecs/task-definition.json) |
| **Amazon CloudWatch** | Aggregates structured JSON logs from Fargate & Lambda | [`src/lambdas/alertProcessor.ts`](src/lambdas/alertProcessor.ts) |

---

## Application Component Architecture

```mermaid
flowchart LR
    subgraph Clients["Clinical Clients & Operators"]
        EHR["EHR / Clinic Feed"]
        UI["Live Admin Console (/)"]
    end

    subgraph API["PulseBridge Express Service (TypeScript)"]
        AUTH["JWT Auth (/api/auth)"]
        FHIR["FHIR R4 Validator & Mapper"]
        HL7["HL7 v2 Segment Parser"]
        EVAL["LOINC Vital Alert Evaluator"]
        REPO["ClinicalRepository Interface"]
    end

    subgraph Storage["Persistence Layer"]
        PG[("PostgreSQL 16 (db/schema.sql)")]
        MEM[("In-Memory Store (Local Dev / Test)")]
    end

    EHR -->|"Bearer JWT + FHIR Bundle"| FHIR
    EHR -->|"Bearer JWT + HL7 v2"| HL7
    UI -->|"POST /api/auth/login"| AUTH
    UI -->|"Authenticated API Calls"| API

    FHIR --> EVAL
    HL7 --> EVAL
    EVAL --> REPO
    REPO -->|"DATABASE_URL set"| PG
    REPO -->|"Fallback / Unit Tests"| MEM
```

---

## Data Flow (Intake Sequence)

```mermaid
sequenceDiagram
    autonumber
    participant Client as Admin Console / EHR Client
    participant Auth as JWT Auth Middleware
    participant Route as Intake Router (/api/intake/*)
    participant Norm as FHIR Mapper / HL7 Parser
    participant Rules as Vital Alert Evaluator
    participant DB as ClinicalRepository (PostgreSQL)

    Client->>Auth: POST /api/intake/fhir or /hl7 (Bearer JWT)
    Auth-->>Client: 401 Unauthorized (if invalid/expired token)
    Auth->>Route: Forward authenticated request
    Route->>Norm: Parse & validate payload (Zod / segment checks)
    Norm-->>Route: NormalizedIntakeBundle
    Route->>Rules: Evaluate observations against LOINC thresholds
    Rules-->>Route: ClinicalAlert[] (warning / critical)
    Route->>DB: Transactional upsert (patient, encounters, observations, alerts)
    DB-->>Route: Saved intake summary
    Route-->>Client: 201 Created (normalized bundle + alerts)
```

---

## Database Schema

Defined in [`db/schema.sql`](db/schema.sql) with foreign-key integrity and query-path indexes on `(patient_id, started_at DESC)`, `(patient_id, recorded_at DESC)`, `code`, and `(patient_id, created_at DESC)`.

```mermaid
erDiagram
    PATIENTS ||--o{ ENCOUNTERS : has
    PATIENTS ||--o{ OBSERVATIONS : records
    ENCOUNTERS ||--o{ OBSERVATIONS : groups
    OBSERVATIONS ||--o{ CLINICAL_ALERTS : triggers
    PATIENTS ||--o{ CLINICAL_ALERTS : receives

    PATIENTS {
        uuid id PK
        varchar external_id UK
        varchar first_name
        varchar last_name
        varchar gender
        date birth_date
        varchar phone
    }
    ENCOUNTERS {
        uuid id PK
        varchar external_id UK
        uuid patient_id FK
        varchar status
        varchar encounter_class
        timestamptz started_at
    }
    OBSERVATIONS {
        uuid id PK
        varchar external_id UK
        uuid patient_id FK
        uuid encounter_id FK
        varchar code
        varchar display
        double value
        varchar unit
        timestamptz recorded_at
    }
    CLINICAL_ALERTS {
        uuid id PK
        uuid observation_id FK
        uuid patient_id FK
        varchar code
        varchar severity
        text message
    }
```

---

## Key Architectural Decisions

| Decision | Choice | Rationale |
| :--- | :--- | :--- |
| **Canonical Internal Model** | Normalize both `FHIR R4` and `HL7 v2` into [`NormalizedIntakeBundle`](src/models/clinical.ts) at the boundary | Isolates persistence, alert rules, and API responses from upstream format differences; adding new formats only requires a new mapper. |
| **Idempotent Transactional Upserts** | `INSERT ... ON CONFLICT (external_id) DO UPDATE` inside `BEGIN/COMMIT` in [`PostgresClinicalRepository`](src/repositories/clinicalRepository.ts) | Healthcare feeds routinely retry deliveries; keying on `external_id` prevents duplicate patients, encounters, or observations. |
| **Repository Abstraction** | `ClinicalRepository` interface backed by PostgreSQL or [`InMemoryClinicalRepository`](src/repositories/clinicalRepository.ts) | Keeps domain logic decoupled from `pg`, enabling fast deterministic Supertest runs and zero-setup local UI previews without Docker. |
| **Pure Alert Evaluation** | Deterministic threshold evaluation in [`vitalEvaluator.ts`](src/alerts/vitalEvaluator.ts) | Keeps clinical rules easy to unit-test and cleanly portable to an asynchronous worker / Lambda in the next phase. |
| **Security & Auth Boundaries** | Timing-safe credential check (`crypto.timingSafeEqual`), 8h JWTs protecting `/api/*`, public `/health`, `textContent`-only UI rendering | Supports load-balancer health checks without auth while protecting clinical routes and preventing DOM-based XSS in the Admin Console. |

---

## Supported LOINC Vital Rules

Implemented in [`src/alerts/vitalEvaluator.ts`](src/alerts/vitalEvaluator.ts):

| LOINC Code | Vital Sign | Warning Thresholds | Critical Thresholds |
| :--- | :--- | :--- | :--- |
| `8480-6` | Systolic blood pressure | `>= 140` or `<= 90` | `>= 180` or `<= 70` |
| `8462-4` | Diastolic blood pressure | `>= 90` or `<= 60` | `>= 120` or `<= 45` |
| `8867-4` | Heart rate | `>= 100` or `<= 50` | `>= 130` or `<= 40` |
| `59408-5` | Oxygen saturation (SpO2) | `<= 94` | `<= 90` |
| `2339-0` / `2345-7` | Blood glucose | `>= 180` or `<= 70` | `>= 250` or `<= 54` |
| `8310-5` | Body temperature | `>= 38.0` or `<= 35.5` | `>= 39.5` or `<= 34.0` |

---

## API Endpoints

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Health check for container/load-balancer probes |
| `POST` | `/api/auth/login` | Public | Exchange admin credentials for a Bearer JWT |
| `GET` | `/api/auth/me` | Bearer JWT | Verify current admin session |
| `POST` | `/api/intake/fhir` | Bearer JWT | Validate, normalize, alert, and store a FHIR R4 `Bundle` |
| `POST` | `/api/intake/hl7` | Bearer JWT | Parse, normalize, alert, and store an HL7 v2 message |
| `GET` | `/api/patients` | Bearer JWT | List ingested patients with encounter/observation/alert counts |
| `GET` | `/api/patients/:externalId` | Bearer JWT | Fetch full normalized patient record, encounters, vitals, and alerts |
| `GET` | `/api/alerts` | Bearer JWT | List triggered clinical alerts |
| `GET` | `/api/stats` | Bearer JWT | Aggregate counts for dashboard KPIs |

---

## Getting Started

### 1. Install & Run Locally (In-Memory Mode)

```bash
npm install
cp .env.example .env
npm run dev
```

Open **`http://localhost:4000`** to access the **Live Admin Console**.
Default local dev credentials (override via `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`):
- **Email:** `admin@pulsebridge.local`
- **Password:** `PulseBridge!2026`

### 2. Run Full Stack with PostgreSQL & LocalStack (`SNS → SQS → Lambda`)

```bash
docker compose up -d
DATABASE_URL=postgresql://pulsebridge:pulsebridge@localhost:5432/pulsebridge \
AWS_ENDPOINT_URL=http://localhost:4566 \
AWS_REGION=us-east-1 \
AWS_ACCESS_KEY_ID=test \
AWS_SECRET_ACCESS_KEY=test \
SNS_TOPIC_ARN=arn:aws:sns:us-east-1:000000000000:pulsebridge-observations \
npm run dev
```

In a second terminal, start the local SQS worker bridging LocalStack SQS to the Lambda handler:

```bash
DATABASE_URL=postgresql://pulsebridge:pulsebridge@localhost:5432/pulsebridge npm run worker
```

### 3. Typecheck, Test & Production Build

```bash
npm run typecheck
npm test
npm run build
```

Test suites in [`tests/`](tests/):
- `tests/models.test.ts` — FHIR R4 Zod schema validation
- `tests/fhirMapper.test.ts` — FHIR Bundle normalization & reference integrity
- `tests/hl7Parser.test.ts` — HL7 v2 `MSH`/`PID`/`PV1`/`OBX` parsing & edge cases
- `tests/vitalEvaluator.test.ts` — LOINC warning and critical vital threshold rules
- `tests/api.test.ts` — Supertest API integration tests (auth, intake, alerts, 400/401 errors)
- `tests/alertProcessor.test.ts` — SQS/SNS Lambda handler & partial batch failure reporting
- `tests/snsPublisher.test.ts` — AWS SNS `PublishCommand` event publishing

---

## Project Structure

```text
PulseBridge/
├── .github/workflows/ci.yml         # GitHub Actions CI (typecheck, Jest coverage, build)
├── db/
│   └── schema.sql                   # Normalized PostgreSQL schema & indexes
├── docs/
│   └── aws-architecture.svg         # AWS Cloud-Native Architecture diagram
├── infra/
│   ├── ecs/task-definition.json     # AWS ECS Fargate task definition
│   ├── k8s/deployment.yaml          # Kubernetes Deployment & ClusterIP Service
│   └── localstack/init-aws.sh       # LocalStack SNS topic, SQS queue & DLQ bootstrap
├── public/
│   ├── index.html                   # Admin Console UI
│   ├── styles.css
│   └── app.js
├── src/
│   ├── alerts/vitalEvaluator.ts     # LOINC vital threshold evaluation
│   ├── auth/jwtAuth.ts              # Timing-safe login & JWT middleware
│   ├── events/
│   │   └── clinicalEventPublisher.ts # AWS SNS event publisher
│   ├── lambdas/alertProcessor.ts    # AWS Lambda SQS vital-alert handler
│   ├── mappers/fhirMapper.ts        # FHIR R4 Bundle -> internal model
│   ├── models/
│   │   ├── clinical.ts              # Canonical domain interfaces
│   │   └── fhir.ts                  # Strict FHIR R4 Zod schemas
│   ├── parsers/hl7Parser.ts         # HL7 v2 segment parser
│   ├── repositories/
│   │   └── clinicalRepository.ts    # PostgreSQL & In-Memory repositories
│   ├── routes/
│   │   ├── authRoutes.ts
│   │   └── intakeRoutes.ts
│   ├── workers/sqsPoller.ts         # Local SQS -> Lambda bridge for LocalStack
│   ├── app.ts                       # Express app factory
│   └── server.ts                    # Server entrypoint
├── tests/                           # Jest unit & Supertest integration suites
├── Dockerfile                       # Multi-stage production container build
├── docker-compose.yml               # PostgreSQL 16 + LocalStack (SNS/SQS)
├── jest.config.cjs
├── package.json
├── tsconfig.build.json
└── tsconfig.json
```

---

## Roadmap

- [x] **Phase 1:** TypeScript setup, FHIR R4 Zod schemas, canonical domain models, and PostgreSQL schema
- [x] **Phase 2:** HL7 v2 parser, FHIR Bundle mapper, LOINC vital alert evaluator, and unit tests
- [x] **Phase 3:** Express REST API, JWT admin auth, PostgreSQL repository, Live Admin Console, and Supertest integration tests
- [x] **Phase 4:** Event-driven AWS `SNS → SQS → Lambda` alert worker (with LocalStack in `docker-compose.yml`)
- [x] **Phase 5:** Production `Dockerfile`, ECS Fargate & Kubernetes manifests, and GitHub Actions CI pipeline


