FROM node:22.15.1-alpine3.21
WORKDIR /app
COPY dpop.mjs soar.mjs server.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
