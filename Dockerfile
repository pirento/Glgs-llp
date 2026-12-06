# One image for every service; docker-compose picks the service with the command.
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
ENV NODE_ENV=production
RUN npm ci --omit=dev
COPY shared ./shared
COPY services ./services
COPY scripts ./scripts
# Daily backups are written here; docker-compose keeps them in a volume.
RUN mkdir -p backups && chown node backups
USER node
CMD ["node", "services/gateway/index.js"]
