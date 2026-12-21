export default {
  testEnvironment: 'node',
  transform:       {},
  testTimeout:     120_000,
  testMatch:       ['**/test/**/*.test.js'],
  projects: [
    {
      displayName:     'unit',
      testEnvironment: 'node',
      transform:       {},
      testMatch:       ['**/test/algorithms/**/*.test.js'],
    },
    {
      displayName:     'concurrency',
      testEnvironment: 'node',
      transform:       {},
      testMatch:       ['**/test/concurrency/**/*.test.js'],
    },
    {
      displayName:     'integration',
      testEnvironment: 'node',
      transform:       {},
      testMatch:       ['**/test/integration/**/*.test.js'],
    },
  ],
};
