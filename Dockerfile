FROM node:20-alpine AS base
WORKDIR /app

# Install dependencies first (layer caching: deps change less than source)
COPY package*.json ./
RUN npm ci --omit=dev

# Copy source
COPY src/ ./src/
COPY config.yml ./

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser

EXPOSE 3000
ENV NODE_ENV=production

CMD ["node", "src/server.js"]
