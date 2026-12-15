# Base image with Node.js 24 LTS (Slim); Puppeteer 26 requires Node >= 22.12
FROM node:24-slim

# Install latest Chromium and required Linux dependencies for headless Puppeteer
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        chromium \
        fonts-liberation \
        fonts-noto-color-emoji \
        fonts-ipafont-gothic \
        fonts-wqy-zenhei \
        fonts-thai-tlwg \
        fonts-kacst \
        fonts-freefont-ttf \
        libappindicator3-1 \
        libasound2 \
        libatk-bridge2.0-0 \
        libatk1.0-0 \
        libc6 \
        libcairo2 \
        libcups2 \
        libdbus-1-3 \
        libexpat1 \
        libfontconfig1 \
        libgbm1 \
        libgcc1 \
        libglib2.0-0 \
        libgtk-3-0 \
        libnspr4 \
        libnss3 \
        libpango-1.0-0 \
        libpangocairo-1.0-0 \
        libstdc++6 \
        libx11-6 \
        libx11-xcb1 \
        libxcb1 \
        libxcomposite1 \
        libxcursor1 \
        libxdamage1 \
        libxext6 \
        libxfixes3 \
        libxi6 \
        libxrandr2 \
        libxrender1 \
        libxss1 \
        libxtst6 \
        ca-certificates \
        curl \
    && rm -rf /var/lib/apt/lists/*

# Environment variables for Puppeteer in Docker
ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    NODE_ENV=production \
    PORT=3000

# Set working directory
WORKDIR /app

# Copy package files first for cached layer builds
COPY package*.json ./

# Install dependencies (production only)
RUN npm ci --omit=dev

# Copy application source code
COPY . .

# Runtime data belongs to the unprivileged Node user
RUN mkdir -p storage/screenshots && chown -R node:node /app

USER node

# Expose port
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD curl -fsS http://localhost:3000/ready || exit 1

# Start application
CMD ["node", "server.js"]
