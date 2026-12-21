import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// Render only counts. Raw failures and logs belong in the private test workspace.
export function verify(report, specs) {
  assert.equal(report.success, true);
  assert.equal(report.numFailedTests, 0);
  assert.equal(report.numFailedTestSuites, 0);
  assert.equal(report.numPendingTests, 0);
  assert.equal(report.numPendingTestSuites, 0);
  assert.equal(report.numTodoTests, 0);
  assert.ok(report.numTotalTests > 0);
  assert.equal(report.numPassedTests, report.numTotalTests);
  const paths = new Set();
  let count=0;
  for(const file of report.testResults){
    assert.equal(file.status,'passed');
    const name=relative(process.cwd(),file.name).split(sep).join('/');
    assert.ok(!paths.has(name),'Duplicate suite');
    paths.add(name);
    for (const test of file.assertionResults) {
      assert.equal(test.status,'passed');
      count++;
    }
  }
  assert.equal(count, report.numTotalTests);
  assert.equal(paths.size, specs.length);
  for(const name of specs) assert.ok(paths.has(name),'A required test file was not collected');
  return [count, paths.size];
}
export function inventory(){
  return ['src','api'].flatMap(root=>readdirSync(root,{recursive:true,withFileTypes:true})
    .filter(x=>x.isFile() && x.name.endsWith(root==='src'?'.spec.ts':'.spec.mjs'))
    .map(x=>[relative(process.cwd(),x.parentPath),x.name].join('/').split(sep).join('/')));
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [tests,files]=verify(JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')),inventory());
  console.log('Passed '+tests+' checks across '+files+' files.');
}
