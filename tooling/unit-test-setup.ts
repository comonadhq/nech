const SERVERS_OF_A_BROWSER_RUN = [
  "NECH_WEB_ORIGIN",
  "NECH_API_URL",
  "NECH_DOCS_ORIGIN",
];

for (const name of SERVERS_OF_A_BROWSER_RUN) delete process.env[name];
