FROM node:22-bookworm-slim

# LibreOffice (alleen Writer, zonder schermonderdelen) om Word-bestanden om te zetten
# naar PDF en te bewerken op de kiosk. Lettertypes die qua maat gelijk zijn aan die
# van Word (Calibri -> Carlito, Cambria -> Caladea, Arial/Times -> Liberation),
# zodat pagina's net zo uitvallen als in Word.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    libreoffice-writer-nogui \
    fonts-crosextra-carlito fonts-crosextra-caladea fonts-liberation2 fonts-dejavu-core fonts-noto-core \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV UPLOADS_ROOT=/data/uploads
ENV SOFFICE_PATH=/usr/bin/soffice

RUN mkdir -p /data/uploads/copy1 /data/uploads/copy2 /data/uploads/copy3 /data/uploads/copy4

EXPOSE 3000

CMD ["npm", "start"]
