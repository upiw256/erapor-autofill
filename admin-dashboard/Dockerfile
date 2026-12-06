FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8788 \
    COOKIE_SECURE=true

WORKDIR /app
COPY --chown=node:node server.js ./server.js
USER node

EXPOSE 8788
CMD ["node", "server.js"]
