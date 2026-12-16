import * as migration_20261216_205429_migration from './20261216_205429_migration';

export const migrations = [
  {
    up: migration_20261216_205429_migration.up,
    down: migration_20261216_205429_migration.down,
    name: '20261216_205429_migration'
  },
];
