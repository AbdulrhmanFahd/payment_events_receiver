# The load tests as an image: the same tests on a laptop (docker compose), in GitHub Actions
# (.github/workflows/load-test.yml), or on Google Cloud as a Cloud Run job, against any copy of
# the service.
#
#   docker build -t payment-events-load load
#   docker run --rm -e BASE_URL=https://<service> -e RUN_ID=<unique> -e WEBHOOK_SECRET=<secret> \
#     -e RATE=200 payment-events-load run /load/capacity.js
FROM grafana/k6:2.4.0
COPY *.js /load/
