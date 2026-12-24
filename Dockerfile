FROM node:26-alpine
ENV NODE_ENV=production DB_PATH=/data/exercise.db
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
RUN ln -s /app/bin/user /usr/local/bin/user && mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
CMD ["node", "src/server.ts"]
