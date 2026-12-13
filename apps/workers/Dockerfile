# Convenience alias for building the main processing worker from apps/workers context
# For full monorepo builds, run: docker build -f docker/Dockerfile.worker .
FROM oven/bun:1.4.0-debian
WORKDIR /app
COPY . .
CMD ["bun", "src/index.ts"]
