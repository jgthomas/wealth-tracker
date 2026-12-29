import fs from 'node:fs';
import vm from 'node:vm';
import Papa from 'papaparse';

function read(path) {
  const csv = Papa.parse(fs.readFileSync(path, 'utf8'), {skipEmptyLines:'greedy'});
  if (csv.errors.length) throw Error('Check the input CSV');
  return csv.data;
}
const view = read(process.argv[2]);
const header = view.findIndex(r => r[0] === 'Provider' && r[7] === 'Value');
if (header < 0 || header > 1) throw Error('Expected a Current export');
if (!header) view.unshift(Array(view[1].length).fill(''));
const width = view[1].indexOf('Platform rate');
if (width >= 0) for (const row of view) row.splice(width);
for (const row of view.slice(2)) row[7] = row[7].replace(/[£,\s]/g,'');
const fees = read('private/Fees.csv').slice(1);
vm.runInNewContext(fs.readFileSync('src/Fees.gs','utf8')+'\nappendFees_(view,fees)',{view,fees});
fs.writeFileSync('private/Current.csv', Papa.unparse(view.slice(header)), {mode:0o600});
