# Database design

[日本語](./database.md) | English

This document is the canonical source for the database design.

Where files live and the layer rules are in `docs/architecture.en.md`.

## Tables

### work_items

| Column        | Type    | Meaning                                                                                                                                            |
| ------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | text    | Primary key. NOT NULL                                                                                                                              |
| `title`       | text    | Title. NOT NULL                                                                                                                                    |
| `kind`        | text    | Kind. NOT NULL                                                                                                                                     |
| `description` | text    | Description. NOT NULL. An empty string when there is none                                                                                          |
| `position`    | integer | Order. NOT NULL                                                                                                                                    |
| `status`      | text    | Status. NOT NULL                                                                                                                                   |
| `created_at`  | integer | Creation time. NOT NULL. UTC milliseconds (`timestamp_ms`)                                                                                         |
| `updated_at`  | integer | When the item's own values last changed. NOT NULL. UTC milliseconds (`timestamp_ms`). Equal to `created_at` on creation. Not changed by reordering |
| `deleted_at`  | integer | When the item was marked as deleted. UTC milliseconds (`timestamp_ms`). NULL for an item that is alive                                             |
| `number`      | integer | Sequential number in creation order. NOT NULL. Unique. The number of a removed item is never reused                                                |
| `product_id`  | text    | The product it belongs to. Foreign key to `products.id`. NULL means undecided                                                                      |
| `repository`  | text    | The canonical name (`owner/name`) of the chosen repository. NULL means none is chosen                                                              |
| `finished_at` | integer | When the item became done or canceled. UTC milliseconds (`timestamp_ms`). NULL means it is not finished                                            |

- `number` is assigned from 1, in the order the work items are created
  - The repository assigns it, advancing the value in `counters` inside the same transaction as the insert
  - It has a unique index
  - The number of a purged item is never reused
- NULL in `product_id` means undecided, a proper state of its own
  - When an idea comes up, which product it is about may not be decided yet
- `product_id` has an index
  - It is the child column of a foreign key, so purging a product and counting its work items do not scan the whole table
- `repository` holds the canonical name of the repository, not its ID
  - Removing a repository deletes its row, and restoring it registers it again with a new ID
  - With the name, restoring a removed repository also brings back the choice
- Changing the product resets `repository` to NULL
  - The repositories of the previous product cannot be chosen in the new one
  - When a repository is sent along with the product, it takes the sent value
- Changing the product moves `updated_at` forward
  - The product counts as one of the item's own values
  - A purge that clears the product does not move it (see "Deletion")
- Moving the status does not change `updated_at`
  - The status is not one of the item's own values; it is how far the factory has got
  - A status move writes only when the current status is the expected one
- `finished_at` is written when the item moves to done or canceled
  - Done and canceled can only be reached from in review
  - The time written is when the PR result was taken in
- Moving to an unfinished status resets `finished_at` to NULL
  - So an item retried after being canceled does not stay a finished item
- `finished_at` has an index
  - The done list is read newest finished first, a limited number at a time

### products

| Column       | Type    | Meaning                                                                                                                                                    |
| ------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | text    | Primary key. NOT NULL                                                                                                                                      |
| `name`       | text    | Name. NOT NULL                                                                                                                                             |
| `created_at` | integer | Creation time. NOT NULL. UTC milliseconds (`timestamp_ms`)                                                                                                 |
| `updated_at` | integer | When the name last changed. NOT NULL. UTC milliseconds (`timestamp_ms`). Equal to `created_at` on creation. Not changed by adding or removing repositories |
| `deleted_at` | integer | When the product was marked as deleted. UTC milliseconds (`timestamp_ms`). NULL for a product that is alive                                                |

- `name` is unique among the alive rows (a partial UNIQUE index on `deleted_at IS NULL`)
  - A new product can then take the name of a deleted one
  - Names are case-sensitive
- Products are ordered by creation time
  - Products created at the same time are ordered by ID

### repositories

| Column       | Type    | Meaning                                                                             |
| ------------ | ------- | ----------------------------------------------------------------------------------- |
| `id`         | text    | Primary key. NOT NULL                                                               |
| `product_id` | text    | The product it belongs to. NOT NULL. Foreign key to `products.id`                   |
| `full_name`  | text    | The GitHub `owner/name`. NOT NULL. Stored in the canonical form that GitHub returns |
| `created_at` | integer | Registration time. NOT NULL. UTC milliseconds (`timestamp_ms`)                      |

- `(product_id, full_name)` is unique
  - The canonical form makes inputs that differ only in case the same value
- One repository can be registered to several products
- Repositories are ordered by `full_name`
  - The order ignores case
  - Names that are equal ignoring case are in the case-sensitive order
  - So that a repository removed and then restored comes back to the same place
- Neither the default branch nor a clone location is stored
  - Because the default branch can change

### github_owners

| Column       | Type    | Meaning                                                                                   |
| ------------ | ------- | ----------------------------------------------------------------------------------------- |
| `id`         | text    | Primary key. NOT NULL                                                                     |
| `name`       | text    | A GitHub user or organization name. NOT NULL. Stored as typed, without surrounding spaces |
| `created_at` | integer | Registration time. NOT NULL. UTC milliseconds (`timestamp_ms`)                            |

- Holds the owners searched when a repository is registered by its name alone
- Owners do not belong to a product. The factory has one set
- `name` is unique ignoring case (a UNIQUE index on `lower(name)`)
  - GitHub names ignore case
  - SQLite's `lower()` changes ASCII letters only
  - Names consist of letters, digits, and hyphens, so that is enough
- The limit on the number of owners is checked in the same transaction as the write
  - The value of the limit lives in the domain layer
- Owners are ordered by registration time
  - Owners registered at the same time are ordered by ID

### runs

| Column           | Type    | Meaning                                                                                                    |
| ---------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `id`             | text    | Primary key. NOT NULL                                                                                      |
| `work_item_id`   | text    | The work item that was run. NOT NULL. Foreign key to `work_items.id`                                       |
| `attempt`        | integer | Which run of the same work item this is. NOT NULL. Counted from 1                                          |
| `repository`     | text    | The canonical name (`owner/name`) of the repository that was run. NOT NULL                                 |
| `branch`         | text    | The branch the run used. NOT NULL. A name free in the clone and on origin is chosen                        |
| `start_sha`      | text    | The commit before the work began. NULL until it is known                                                   |
| `phase`          | text    | The current phase. NOT NULL                                                                                |
| `fix_count`      | integer | How many times a failed check was fixed. NOT NULL                                                          |
| `result`         | text    | The result. NOT NULL. `running` until the run ends                                                         |
| `failure_kind`   | text    | The kind of failure. NULL if the run has not failed                                                        |
| `failure_detail` | text    | The details of the failure. NULL when there are none                                                       |
| `failed_check`   | text    | The name of the check that failed in the last verification. NULL if it passed or has not run               |
| `started_at`     | integer | When the run started. NOT NULL. UTC milliseconds (`timestamp_ms`)                                          |
| `finished_at`    | integer | When the run ended. UTC milliseconds (`timestamp_ms`). NULL if it has not ended                            |
| `active_ms`      | integer | How long the run was working, in milliseconds. Includes the time of the setup and check commands. NOT NULL |
| `cost_usd`       | real    | The last session total the agent reported, in US dollars. NOT NULL                                         |
| `session_id`     | text    | The ID of the agent session, written when `system/init` arrives. NULL when there is none                   |
| `pr_number`      | integer | The number of the pull request it opened. NULL when there is none                                          |
| `pr_url`         | text    | The URL of the pull request it opened. NULL when there is none                                             |
| `extensions`     | text    | A JSON string recording extensions. NULL when there is none. The repository does not read it               |

- Every run adds one row
  - When a work item is purged, its `runs` rows are deleted first (see "Deletion")
- `work_item_id` has an index
  - It is the child column of a foreign key, so purging a work item and reading the runs of one work item do not scan the whole table
- Right after the insert, `phase` is `preparing`, `result` is `running`, the number columns are 0, and the others are NULL
- Runs are ordered from the newest start time
  - Runs that started at the same time are ordered by `attempt`, largest first
- `failed_check` has a value only on a run whose `failure_kind` is `checks_failed`
  - The value is the `name` of an entry in `checks` of `.afk-factory/config.json`
  - A check that failed while the agent was fixing it goes back to NULL once the checks pass
- `cost_usd` is the last total reported by an invocation that completed
  - An invocation stopped by a timeout, a stop, the usage limit, or an extension mismatch reports no total
  - An invocation that exits without a `result` also reports no total
  - The cost of those invocations is not in `cost_usd`, so it can be lower than the actual cost
- The values of `phase`, `result`, and `failure_kind` are decided by the domain

### factory_settings

| Column                    | Type    | Meaning                                                                    |
| ------------------------- | ------- | -------------------------------------------------------------------------- |
| `id`                      | integer | Primary key. Always 1                                                      |
| `auto_run`                | integer | Whether the next item starts automatically. NOT NULL. 0 or 1               |
| `time_limit_minutes`      | integer | The time limit of one run, in minutes. NOT NULL                            |
| `budget_usd`              | real    | The cost limit of one run, in US dollars. NOT NULL                         |
| `usage_threshold_percent` | integer | No new run starts once the usage of the quota reaches this value. NOT NULL |
| `review_backlog_limit`    | integer | No new run starts once this many work items wait for review. NOT NULL      |

- The whole factory has a single row
- When there is no row, the defaults apply
  - The defaults and the allowed ranges are in `factory-settings.ts` in the domain
  - The row is added the first time a setting changes
- A stored value outside its range throws when it is read

### counters

| Column       | Type    | Meaning                                                 |
| ------------ | ------- | ------------------------------------------------------- |
| `name`       | text    | Primary key. NOT NULL. A name for what the value counts |
| `last_value` | integer | The last value assigned. NOT NULL                       |

- It holds one row per name, with the last value assigned
- The only name today is `work_item_number`, used for the `number` of work items
- A value is not assigned as the maximum of the rows plus one
  - After the row with the largest value is purged, the same value would be assigned again

## Column and constraint rules

- The kind and status columns have no CHECK constraint
  - Adding a value would otherwise force SQLite to rebuild the table
  - Invalid values are rejected in the infrastructure layer when rows are read back
  - This relies on the server process being the only one that writes to the database (see "Database" in `docs/architecture.en.md`)
- The position columns have no UNIQUE constraint
  - A later renumbering would otherwise make middle rows collide
  - Rows with the same value are ordered by ID
- The tables are not STRICT
  - drizzle-kit cannot generate STRICT tables
  - Adding it by hand would be lost when the table is rebuilt
- Timestamps are stored as integer milliseconds (`timestamp_ms`)
  - Whole seconds would break the order of rows within the same second
  - There is no database default
  - The source of truth for time is the Clock port
- Foreign keys have no `ON DELETE` action (the default NO ACTION)
  - Neither `CASCADE` nor `SET NULL` is used
  - To delete a parent, clean up its children explicitly first
  - With immediate constraints, both NO ACTION and RESTRICT make deleting the parent fail
  - drizzle-kit 0.31 does not emit `ON DELETE` when it adds a column to an existing table
  - So specifying `restrict` would leave the snapshot and the database disagreeing
  - That disagreement would not show up in a diff either
- The condition (`where`) of a partial UNIQUE index embeds no values
  - drizzle-kit keeps only the SQL text and drops embedded values

## Deletion

- Work items are soft-deleted
  - Deleting sets `deleted_at` to the time
  - Restoring sets `deleted_at` back to NULL
  - The screen's "Undo" can then bring the item back
- Listing, getting one item, and updating an item's values only touch rows whose `deleted_at` is NULL
- Deleting changes neither `updated_at` nor `position`
  - `updated_at` changes only when the item's own values change
  - `position` stays so that a restored item comes back right after the row it followed (see "Order")
- The next position is taken from the maximum including deleted rows
  - If a new row took the position of a deleted row, restoring it would leave two rows with the same position
- The server permanently removes rows deleted more than 30 days ago
  - It runs once when the server starts, then every 24 hours
  - Rows deleted exactly 30 days ago are removed too
  - 30 days matches the usual trash period of other apps
  - It deletes the `runs` rows of those items first
    - The foreign key on `runs.work_item_id` would stop the items from being deleted
    - It deletes them in the same transaction, so no state remains where only the runs are gone

### Products and repositories

- Products are soft-deleted, like work items
- The repository rows of a deleted product stay until the purge
- Restoring the product brings its repositories back
- Deleting a product leaves `product_id` of its work items as it is
  - Restoring the product then brings its work items back to it
- When work items are read, a deleted product is returned as undecided
  - Only alive products are joined, and an item without one is undecided
- Listing, getting one product, renaming, and registering or removing a repository only touch alive products
- A name may not repeat among the alive products
  - The partial UNIQUE index checks it on add, rename, and restore
  - A violation is returned as `name_taken` on the name field
- Registering the same repository to one product twice is prevented by turning the UNIQUE violation into `already_registered`
- Repositories are not soft-deleted
  - Because work items refer to them by name, not by ID
- Removing a repository deletes the row
- The server permanently removes products deleted more than 30 days ago
  - The schedule is the same as for work items
  - It removes them in one transaction
  - It removes them in this order
    1. Set `product_id` of the work items of those products to NULL
    2. Delete the repositories of those products
    3. Delete the products
  - Setting `product_id` to NULL includes soft-deleted work items
    - Otherwise the foreign key stops the product from being deleted
  - Setting `product_id` to NULL does not change `updated_at`
    - A purge is not a change to the item's own values
- Work items and products are purged in separate attempts
  - So that a failure in one does not stop the other

### GitHub owners

- Owners are not soft-deleted
  - Because nothing refers to them
- Removing an owner deletes the row
- "Undo" adds the same name again as a new row, with the registration time it had before
  - Owners are ordered by registration time, so it comes back to its place
  - The ID is new
- Duplicates and the limit are checked both on add and on "Undo"

## Order

- Reordering takes the item to move and the item to place it after (none when moving to the top)
- One transaction renumbers every row from 0, deleted rows included
  - Only rows whose position changes are written
  - `updated_at` does not change
- A deleted row is attached to the nearest live row above it and moves with it
  - Deleted rows above the first live row stay at the top
  - An item moved to the top goes after those deleted rows
  - A move never changes which row a deleted row is attached to
- A restored row comes back right after the row it was attached to
  - If nothing was reordered in between, that is its old place
  - If rows were reordered, it may land between different neighbors
- If the item to move is missing or deleted, nothing changes
- If the item to place it after is missing or deleted, nothing changes
  - This means the screen is out of date, so the API returns 409

## Writing SQL

- Write SQL as Drizzle queries or as `sql` tagged templates
  - Pass values through the template's placeholders. Drizzle sends them as parameters
- Do not use `sql.raw` or SQL built by joining strings
  - This keeps input from being interpreted as SQL statements
- Do not enable Drizzle's logging
  - The logged SQL would contain the input

## Where the database lives

`resolveDatabasePath` decides the location in this order.

- If `DATABASE_PATH` is set, it is used
  - The value is a file path or `:memory:`
  - A relative path is resolved against the repository root
  - SQLite `file:` URIs are not supported
  - A value that starts with `file:` is treated as a relative file path
  - No file is created for `:memory:`
  - An empty string counts as unset
- If `NODE_ENV` is `production`, the database lives outside the repository
  - If `XDG_DATA_HOME` is an absolute path, it is `$XDG_DATA_HOME/afk-factory/afk-factory.db`
  - A relative `XDG_DATA_HOME` is ignored, following the XDG Base Directory specification
  - Otherwise, it is `~/.local/share/afk-factory/afk-factory.db`
  - It lives outside the repository so that `git clean` and removing a worktree cannot delete it
- Otherwise, it is `data/afk-factory.dev.db` in the repository
  - This keeps migrations from a work branch away from the database you use day to day
  - You can delete the development database at any time
  - A database that `bun run db:reset` can recreate is not backed up before migrations
  - If `DATABASE_PATH` points outside `data/`, the database is backed up even outside production mode

## Migrations

- Generate them with `bun run db:generate` and commit the output as is
- The output is excluded from `bun fmt` (`bunfig.toml`)
- Migrations only move forward
- To go back, restore the backed-up database
- The development database in `data/` is not backed up, so recreate it instead of going back
- To add a NOT NULL column without a default to a table that already has rows, split the change into three migrations
  - SQLite rejects the generated `ALTER TABLE ... ADD ... NOT NULL` on a table with rows
  - First: add the column as nullable in `schema.ts` and generate it with `bun run db:generate`
  - Second: create an empty migration with `bun run db:generate --custom` and write an `UPDATE` that fills the existing rows
  - Third: make the column NOT NULL and generate it with `bun run db:generate`. drizzle-kit emits SQL that rebuilds the table
  - Do not add the column with `--custom` alone
    - A `--custom` snapshot copies the previous one, so it lacks the column and the next `db:generate` emits a diff
  - After the three, run `bun run db:generate` and confirm that it creates no new file

## Recreating the development database

- The development database can stop matching the code's migrations
  - After switching branches, when a migration from another branch is left in the database
  - When the SQL of an applied migration was edited
  - When the database is ahead of the code
- In that case, `bun dev` fails to start and tells you to recreate the database with `bun run db:reset`
  - It never deletes the database silently
  - It does not show this message wherever `bun run db:reset` would refuse (see below)
- `bun run db:reset` recreates the development database
- It deletes the database file, `-wal`, and `-shm`, then creates an empty database with the migrations applied
- The data in it is lost
- It finds the location with `resolveDatabasePath`, the same way the server does
- It only recreates files inside `data/` in the repository
  - It never touches the database you use day to day
  - If `DATABASE_PATH` points outside `data/`, it fails without deleting anything
  - If following symbolic links leads outside `data/`, it also fails
    - It follows links to folders and a link that is the database file itself
  - If the path goes through a broken symbolic link, it also fails
  - If the path cannot be resolved (a file used as a folder, a loop of links, and so on), it also fails
- If `NODE_ENV` is `production`, it fails without deleting anything
- If `DATABASE_PATH` is `:memory:`, it fails without deleting anything
- Stop a running `bun dev` before running it
  - A running server keeps the deleted file open

## Opening the database

`openDatabase` does the following, in this order.

- It reads the migrations folder
  - It reads it before creating any folder or file, so a broken folder does not leave an empty database behind
  - It gets the date (`when`) and the SHA-256 of the SQL for each entry
- If the dates in the journal are not strictly ascending, opening fails
  - The drizzle migrator only applies entries dated after the newest applied one
  - It would silently skip an entry with an older date
  - If the dates are ascending and the applied rows match the head of the journal, every pending entry is always newer than the newest applied one
- For a file database whose containing folder does not exist, it creates the folder with mode 0700
  - The mode of a folder that already exists is not changed, because `DATABASE_PATH` may point into a shared folder such as `/tmp`
- It connects to the database
  - If the file does not exist, an empty file is created
  - For a new file, only the folder and this empty file are created up to the step that reads the applied migrations
  - For an existing WAL database, reading the applied migrations also creates `-wal` and `-shm`
- It sets `busy_timeout` to 5000 milliseconds
  - This is a setting of the connection only and writes nothing to the file
  - The next read waits instead of failing while another process is writing
- It reads the applied migrations from `__drizzle_migrations`, ordered by date
  - If the table does not exist, it treats this as no migrations applied
- It checks that the applied migrations match the journal
  - If they do not match, opening fails without changing the file mode, setting WAL or `synchronous`, taking a backup, or applying migrations
  - If more migrations are applied than the journal has, the database is ahead of the code, so opening fails
  - If the dates and SHA-256 hashes of the applied migrations do not match the start of the journal, in the same order, opening fails
    - This also finds a migration that another branch applied to the database
    - This also finds an applied migration whose SQL was edited
  - For these mismatches, it throws `MigrationMismatchError`
    - A journal that is not ascending is a bug in the code, so it throws a different error
- For a file database, it sets the file mode to 0600
  - It also sets the `-wal` and `-shm` files to 0600 in the same step, if they exist
  - When SQLite reads a WAL database, it creates `-wal` and `-shm` with the same mode as the main file
  - If an existing database has mode 0644, these files have already been created with mode 0644 when the applied migrations are read
- It enables WAL
  - This only takes effect for file databases. Nothing changes for `:memory:`
- It sets `synchronous` to `NORMAL`
- If there are pending migrations and the file already existed, it backs the file up before applying them
  - Pending means the journal has more entries than the number applied
  - The backup goes to `backups/`, in the same folder as the database file
  - If `backups/` does not exist, it is created with mode 0700
  - The mode of an existing `backups/` is not changed, because `DATABASE_PATH` may point into a shared folder
  - It is written with `VACUUM INTO`, because copying only the `.db` file loses data under WAL
  - The backup file gets mode 0600
  - A newly created file and `:memory:` are not backed up
  - Nothing is backed up when there are no pending migrations
  - Nothing is backed up when the caller passes `backup: false`
  - The server passes `backup: false` only for a database that `bun run db:reset` can recreate
  - It does not pass `backup: false` for a database in production mode or outside `data/`
- It turns `foreign_keys` off while the migrations are applied
  - This keeps child rows from being deleted when a table is rebuilt
  - `PRAGMA foreign_keys` has no effect inside the migrator's transaction, so it is turned off before `migrate`
- After applying the migrations, it runs `PRAGMA foreign_key_check`
  - If it returns any rows, opening fails
  - If this run's migrations caused it, the migrations are already committed
    - The error includes the path of the backup file, or says that no backup was taken
    - To go back, restore the database from `backups/<time>.db`
  - If the database has been broken since an earlier start, this run applied nothing
    - The error says the database has foreign key violations and gives the location of `backups/`
    - With `backup: false`, it does not give the location of `backups/`
    - The backup from the first failing start may be in `backups/`
    - If the first start created a new file, there is no backup
- It turns `foreign_keys` on
- If any step fails, it closes the connection and throws
  - The server exits without starting to listen
