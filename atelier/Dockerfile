FROM node:22-alpine

RUN apk add --no-cache bash git python3 alpine-sdk

WORKDIR /workspace

COPY entrypoint.sh vite.atelier.config.mjs /opt/atelier/

EXPOSE 3000 4000

ENTRYPOINT ["/opt/atelier/entrypoint.sh"]
