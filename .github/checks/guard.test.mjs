import { strict as assert } from 'node:assert';
import { verify, inventory } from './verify-report.mjs';
import { readFileSync } from 'node:fs';
const r=JSON.parse(readFileSync(process.argv[2],'utf8'));
const specs=inventory();
const [tests,files]=verify(r,specs);
const bad=[
  {},{...r,success:false},{...r,numFailedTests:1},{...r,numPendingTests:1},{...r,numTodoTests:1},
  {...r,numFailedTestSuites:1},{...r,numPendingTestSuites:1},{...r,numTotalTests:0,numPassedTests:0},
  {...r,testResults:r.testResults.slice(1)},
  {...r,testResults:[r.testResults[1],...r.testResults.slice(1)]},
  {...r,testResults:[{...r.testResults[0],status:'failed'},...r.testResults.slice(1)]}
];
for (const invalid of bad) assert.throws(()=>verify(invalid,specs));
assert.throws(()=>verify(r,[...specs,'src/omitted.spec.ts']));
console.log(tests+' tests across '+files+' files. '+(bad.length+1)+' invalid reports rejected.');
