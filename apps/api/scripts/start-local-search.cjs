const { existsSync } = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createConnection } = require('node:net');
require('dotenv').config({ quiet: true });

const root = path.resolve(__dirname, '../../../.b06-local');
const home = path.join(root, 'elasticsearch-8.19.1');
const enabled = process.env.MARKETPLACE_ELASTICSEARCH_ENABLED === 'true';
if (
  process.platform !== 'win32' ||
  !enabled ||
  process.env.ELASTICSEARCH_NODE !== 'http://127.0.0.1:9200' ||
  !existsSync(path.join(home, 'bin', 'elasticsearch.bat'))
) {
  if (!process.argv.includes('--optional')) {
    console.error(
      'The local Windows search installation is unavailable or disabled.',
    );
    process.exitCode = 1;
  }
} else {
  const probe = createConnection(9200, '127.0.0.1');
  probe.once('connect', () => probe.end());
  probe.once('error', (error) => {
    if (error.code !== 'ECONNREFUSED') return;
    try {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$env:TEMP=(New-Item -ItemType Directory -Path es-temp -Force).FullName; $env:TMP=$env:TEMP; $env:ES_TMPDIR=$env:TEMP; $env:ES_JAVA_OPTS='-Xms512m -Xmx512m'; $env:ES_PATH_CONF=(Resolve-Path elasticsearch-8.19.1/config).Path; Start-Process -WindowStyle Hidden -FilePath ./elasticsearch-8.19.1/bin/elasticsearch.bat -RedirectStandardOutput es.log -RedirectStandardError es.err -ErrorAction Stop",
        ],
        { cwd: root, windowsHide: true, stdio: 'inherit' },
      );
      console.log('Starting local Elasticsearch on 127.0.0.1:9200');
    } catch {
      console.warn(
        'Local Elasticsearch could not start. Search will use PostgreSQL.',
      );
      if (!process.argv.includes('--optional')) process.exitCode = 1;
    }
  });
}
