# Visualizador de radares meteorologicos

Aplicacao para visualizar volumes dos radares de Chapeco e Porto Alegre no mapa Leaflet. Chapeco fornece volumes Rainbow 5 (`.vol`) por FTP; Porto Alegre fornece volumes ODIM HDF5 (`.h5`/`.hdf5`) pelo Google Cloud Storage. O navegador decodifica os dois formatos e renderiza as varreduras em WebGL.

## Executar

Requer Node.js 22.12 ou superior.

```powershell
npm install
npm run build
npm start
```

Abra `http://localhost:3000`. Para desenvolvimento com atualizacao automatica, use dois terminais: `npm start` para o servidor e `npm run dev` para o Vite em `http://localhost:5173`.

## Fontes de dados

Chapeco usa FTP. Configure `FTP_PASS` (ou `FTP_PASSWORD`) no ambiente do servidor. Os padroes sao servidor `200.19.216.131`, porta `21`, usuario `defesars` e diretorio `/CHP/VOL/`. Ajuste com `FTP_SERVER`, `FTP_PORT`, `FTP_USER` e `FTP_PATH`. O servidor consulta a cada 30 segundos e mantem os 10 volumes recentes de cada produto. Rainbow 5 de Chapeco renderiza em WebGL `dBZ`, `dBuZ`, `KDP`, `PhiDP`, `uPhiDP`, `RhoHV`, `V`, `W` e `ZDR`, com escala de cores conforme o produto.

Porto Alegre usa o bucket `radar-rs-meteopress` e o prefixo ODIM `radar/palegre/odim/`. Configure uma credencial Google de leitura com `GOOGLE_CLIENT_EMAIL` e `GOOGLE_PRIVATE_KEY`, `GOOGLE_CREDENTIALS_JSON_B64` ou `GOOGLE_APPLICATION_CREDENTIALS`. Ajuste bucket e prefixo com `GCS_BUCKET` e `POA_ODIM_PREFIX`.

As duas fontes usam o intervalo `RADAR_POLL_SECONDS` e a retencao `RADAR_KEEP_FILES`, ambos com padrao de 30 segundos e 10 arquivos. Configure `RADAR_DATA_DIR` para armazenar os arquivos em disco persistente; por padrao, ficam em `data/radars/chapeco` e `data/radars/poa`.

## Recursos

- Camadas WebGL de Chapeco e POA, exibiveis simultaneamente.
- Selecao independente de volume, campo, elevacao e opacidade.
- Historico de volumes dos ultimos sete dias e reproducao em loop.
- API de leitura em `/api/radars`, `/api/radars/history` e `/api/radars/file/{chapeco|poa}/{nome}`.

A aplicacao nao implementa login. Em hospedagem acessivel pela internet, restrinja o acesso no proxy ou na plataforma de deploy.
