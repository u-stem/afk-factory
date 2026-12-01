# Database design

[日本語](./database.md) | English

This document is the canonical source for the database design.

Where files live and the layer rules are in `docs/architecture.en.md`.

## Tables

### work_items

| Column        | Type    | Meaning                                                    |
| ------------- | ------- | ---------------------------------------------------------- |
| `id`          | text    | Primary key. NOT NULL                                      |
| `title`       | text    | Title. NOT NULL                                            |
| `kind`        | text    | Kind. NOT NULL                                             |
| `description` | text    | Description. NOT NULL. An empty string when there is none  |
| `position`    | integer | Order. NOT NULL                                            |
| `status`      | text    | Status. NOT NULL                                           |
| `created_at`  | integer | Creation time. NOT NULL. UTC milliseconds (`timestamp_ms`) |

### acceptance_criteria

| Column         | Type    | Meaning                                                                  |
| -------------- | ------- | ------------------------------------------------------------------------ |
| `id`           | text    | Primary key. NOT NULL                                                    |
| `work_item_id` | text    | The parent `work_items.id`. NOT NULL. Foreign key (`ON DELETE RESTRICT`) |
| `text`         | text    | The text of the criterion. NOT NULL                                      |
| `position`     | integer | Order within the work item. NOT NULL                                     |

- There is an index on `(work_item_id, position)` (`acceptance_criteria_work_item_id_position_idx`)

## Column and constraint rules

- The kind and status columns have no CHECK constraint
  - Adding a value would otherwise force SQLite to rebuild the table
  - Invalid values are rejected in the infrastructure layer when rows are read back
- The position columns have no UNIQUE constraint
  - A later renumbering would otherwise make middle rows collide
  - Rows with the same value are ordered by ID
- The tables are not STRICT
  - drizzle-kit cannot generate STRICT tables
  - Adding it by hand would be lost when the table is rebuilt
- Timestamps are stored as integer milliseconds (`timestamp_ms`)
  - Whole seconds would break the order of rows within the same second
  - There is no database default. The source of truth for time is the Clock port
- The foreign key uses `ON DELETE RESTRICT`
  - If a parent is about to be deleted, it fails with an error instead of silently deleting the children

## Migrations

- Generate them with `bun run db:generate` and commit the output as is
- The output is excluded from `bun fmt` (`bunfig.toml`)
- Migrations only move forward. To go back, restore the backed-up database

## Opening the database

`openDatabase` does the following, in this order.

- For a file database, it creates the containing folder with mode 0700
- For a file database, it sets the file mode to 0600
- It enables WAL
- It sets `busy_timeout` to 5000 milliseconds
- It sets `synchronous` to `NORMAL`
- If the file already existed and has pending migrations, it backs the file up before applying them
  - The backup goes to `backups/`, in the same folder as the database file
  - It is written with `VACUUM INTO`, because copying only the `.db` file loses data under WAL
  - The backup file gets mode 0600
  - A newly created file and `:memory:` are not backed up
- It turns `foreign_keys` off while the migrations are applied
  - This keeps child rows from being deleted when a table is rebuilt
  - `PRAGMA foreign_keys` has no effect inside the migrator's transaction, so it is turned off before `migrate`
- After the migrations, it runs `PRAGMA foreign_key_check`
  - If it returns any rows, opening fails
- It turns `foreign_keys` on
- It compares the number of applied migrations with the number in the journal
  - The migrator silently skips a migration with an older date that is merged later
  - A development database that is ahead of the code is also found here
  - If the numbers differ, opening fails
- If any step fails, it closes the connection and throws
  - The server exits without starting to listen
