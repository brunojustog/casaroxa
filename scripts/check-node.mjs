/**
 * OPS/BUILD-01 — gate de versão de Node para o BUILD de produção.
 *
 * O build de produção (Next SSG) só é validado em Node 20 (base do Dockerfile e
 * dos RCs). Em Node 24, o prerender da página de erro `/404`/`/_error` quebra com
 * `<Html> should not be imported outside of pages/_document`. Este gate roda no
 * `prebuild` e falha cedo, com mensagem clara, em versões não suportadas — sem
 * bloquear dev/test/install.
 */
const SUPPORTED_MAJOR = 20;
const major = Number(process.versions.node.split(".")[0]);

if (major !== SUPPORTED_MAJOR) {
  console.error(
    `\n[build] Node ${process.versions.node} não é a versão suportada para o build.\n` +
      `[build] Use Node ${SUPPORTED_MAJOR} (ver .nvmrc / .node-version / engines.node).\n` +
      `[build] O Next SSG só é validado em Node ${SUPPORTED_MAJOR}; Node 24 quebra o prerender de /404 (OPS/BUILD-01).\n` +
      `[build] Ex.: nvm install ${SUPPORTED_MAJOR} && nvm use ${SUPPORTED_MAJOR}\n`,
  );
  process.exit(1);
}
