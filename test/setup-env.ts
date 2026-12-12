// Runs before every e2e test file. dotenv never overrides variables that are
// already set, so this wins over NODE_ENV in .env.
process.env.NODE_ENV = 'test';
