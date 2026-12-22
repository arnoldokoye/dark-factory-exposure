FROM node:22.16-alpine

WORKDIR /app

RUN mkdir -p /data

COPY package.json ./
COPY src ./src

ENV PORT=8080
ENV DATA_DIR=/data
ENV PLANNER=best

CMD ["node", "--no-warnings", "src/server.js"]
