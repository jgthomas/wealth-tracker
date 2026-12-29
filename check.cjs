const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const configRoot = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const settingsPath = process.env.TRACKER_PRICE_CONFIG || path.join(configRoot, 'wealth-tracker', 'price-check.json');
if (!fs.existsSync(settingsPath)) {
  throw Error('Provide the private price-check.json path via TRACKER_PRICE_CONFIG');
}
const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
const context = {
  console,
  Utilities: {formatDate: date => date.toLocaleDateString('sv-SE', {timeZone: 'Europe/London'})},
  PropertiesService: {getScriptProperties: () => ({getProperty: name => settings[name]})},
  UrlFetchApp: {
    fetch(url, options) {
      const output = execFileSync('curl', [
        '--silent', '--show-error', '--max-time', '20', '--write-out', '%{http_code}',
        '-X', options.method.toUpperCase(), '-H', 'Content-Type: ' + options.contentType,
        '--data', options.payload, url
      ], {encoding: 'utf8'});
      return {getResponseCode: () => Number(output.slice(-3)), getContentText: () => output.slice(0, -3)};
    }
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'src/RoyalLondon.gs'), 'utf8'), context);
console.log(context.pensionPrice_(settings.fund, process.argv[2]));
