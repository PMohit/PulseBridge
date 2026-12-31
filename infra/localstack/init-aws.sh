#!/bin/bash
set -euo pipefail

echo "Bootstrapping LocalStack SNS & SQS resources for PulseBridge..."

TOPIC_ARN=$(awslocal sns create-topic --name pulsebridge-observations --query 'TopicArn' --output text)
DLQ_URL=$(awslocal sqs create-queue --queue-name pulsebridge-alerts-dlq --query 'QueueUrl' --output text)
DLQ_ARN=$(awslocal sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)

QUEUE_URL=$(awslocal sqs create-queue \
  --queue-name pulsebridge-alerts-queue \
  --attributes "{\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"$DLQ_ARN\\\",\\\"maxReceiveCount\\\":\\\"3\\\"}\"}" \
  --query 'QueueUrl' \
  --output text)
QUEUE_ARN=$(awslocal sqs get-queue-attributes --queue-url "$QUEUE_URL" --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)

awslocal sns subscribe \
  --topic-arn "$TOPIC_ARN" \
  --protocol sqs \
  --notification-endpoint "$QUEUE_ARN" >/dev/null

echo "Created SNS Topic: $TOPIC_ARN"
echo "Created SQS Queue: $QUEUE_URL (DLQ: $DLQ_ARN)"
