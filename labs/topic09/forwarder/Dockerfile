FROM node:22.15.1-alpine3.21
WORKDIR /app
COPY signer.mjs state.mjs server.mjs ./
USER node
EXPOSE 9100
CMD ["node", "server.mjs"]
