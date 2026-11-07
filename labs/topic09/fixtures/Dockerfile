FROM node:22.15.1-alpine3.21
WORKDIR /app
COPY server.mjs ./server.mjs
USER node
EXPOSE 8443
CMD ["node", "server.mjs"]
