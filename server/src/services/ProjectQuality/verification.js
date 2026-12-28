
module.exports = function verification({ issue, finish, metric, select, intelligence }) {
  const tests = select('test');
  const assertions = select('assertion');
  const count = (type) => tests.filter((item) => item.type === type).length;
  const testFiles = intelligence.manifest.files.filter((file) => file.category === 'test' && file.parseStatus === 'parsed').length;
  finish('VER-01', tests.length || assertions.length ? 'OBSERVED_CONTROL' : 'NOT_ASSESSED', [
    metric('test_cases', 'Enabled recognizable test declarations', count('case'), null, 'declarations'),
    metric('assertions', 'Recognized assertion call sites', assertions.length, null, 'call_sites'),
    metric('enabled_body_assertions', 'Recognized assertions directly within enabled test bodies', assertions.filter((item) => item.inEnabledBody).length, assertions.length, 'call_sites'),
    metric('suites', 'Recognized suite declarations', count('suite'), null, 'declarations'),
    metric('setup', 'Recognized test setup declarations', count('setup'), null, 'declarations'),
    metric('mocks', 'Recognized mock and spy declarations', count('mock'), null, 'declarations'),
    metric('skipped_tests', 'Recognized skipped declarations', count('skip'), null, 'declarations'),
    metric('todo_tests', 'Recognized todo declarations', count('todo'), null, 'declarations')
  ], testFiles && !tests.length ? testFiles : 0);

  const links = select('test_import');
  for (const item of links) issue('VER-02', [item], 'OBSERVED_CONTROL', 'DIRECT',
    'A recognized test source imports an application module.',
    'Confirm the test asserts behavior relevant to the imported implementation.', item.target);
  const linkedFiles = new Set(links.map((item) => item.location.path)).size;
  finish('VER-02', links.length ? 'OBSERVED_CONTROL' : testFiles ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('test_source_links', 'Parsed test files with a resolved application import', linkedFiles, testFiles, 'files'),
    metric('application_imports', 'Resolved local application import declarations in tests', links.length, null, 'imports')
  ], testFiles - linkedFiles);

  const docs = select('documentation');
  if (docs.length) issue('VER-03', docs, 'OBSERVED_CONTROL', 'DIRECT',
    'Project documentation includes a recognizable setup or run command.',
    'Verify that the documented commands and services describe the intended environment.');
  finish('VER-03', docs.length ? 'OBSERVED_CONTROL' : 'NOT_ASSESSED', [
    metric('documented_install', 'Recognized installation commands', docs.filter((item) => ['ci', 'install'].includes(item.action)).length, null, 'locations'),
    metric('documented_run', 'Recognized development, build or start commands', docs.filter((item) => ['dev', 'start', 'build'].includes(item.action)).length, null, 'locations')
  ]);
  const configurations = select('configuration');
  const examples = configurations.filter((item) => item.type === 'example');
  const refs = configurations.filter((item) => item.type === 'reference');
  finish('VER-04', configurations.length ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('example_keys', 'Keys extracted from sanitized configuration examples', examples.reduce((sum, item) => sum + item.count, 0), null, 'keys'),
    metric('environment_reads', 'Recognized process environment references', refs.length, null, 'locations'),
    metric('startup_script_keys', 'Recognized build, dev and start script keys', configurations.filter((item) => item.type === 'scripts').reduce((sum, item) => sum + item.count, 0), null, 'keys')
  ], configurations.length ? Math.max(1, refs.length) : 0);
};
