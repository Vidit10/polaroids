FROM node:22-alpine

WORKDIR /app

COPY . .

RUN chown -R node:node /app
USER node

ENV PORT=5173
EXPOSE 5173

CMD ["node", "server.js"]
