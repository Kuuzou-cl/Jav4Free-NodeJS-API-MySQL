-- Jav4Free database schema (MySQL 8).
-- The API queries tables as `jav.<table>`, so the schema must be named `jav`.
--
-- Join tables (jav_category, jav_idol) intentionally have no `id`
-- column: the API runs `SELECT *` over joins with them, and an extra `id` would
-- overwrite the jav / category / idol id in the response.

CREATE DATABASE IF NOT EXISTS jav
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

USE jav;

CREATE TABLE IF NOT EXISTS category (
  id   INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(100) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_category_name (name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS idol (
  id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name   VARCHAR(150) NOT NULL,
  poster VARCHAR(500) NULL,
  hide   TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_idol_name (name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS jav (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code         VARCHAR(50)  NOT NULL,
  title        VARCHAR(500) NULL,
  release_date DATE         NULL,
  video        VARCHAR(500) NULL,
  poster       VARCHAR(500) NULL,
  hide         TINYINT(1)   NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_jav_code (code),
  KEY ix_jav_hide_release (hide, release_date)
) ENGINE=InnoDB;

-- Codes never contain whitespace ("DVAJ-765 " -> "DVAJ-765"), whoever writes the row.
CREATE TRIGGER IF NOT EXISTS trg_jav_code_before_insert BEFORE INSERT ON jav
  FOR EACH ROW SET NEW.code = REGEXP_REPLACE(NEW.code, '[[:space:]]+', '');

CREATE TRIGGER IF NOT EXISTS trg_jav_code_before_update BEFORE UPDATE ON jav
  FOR EACH ROW SET NEW.code = REGEXP_REPLACE(NEW.code, '[[:space:]]+', '');

CREATE TABLE IF NOT EXISTS jav_category (
  jav_id      INT UNSIGNED NOT NULL,
  category_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (jav_id, category_id),
  KEY ix_jav_category_category (category_id),
  CONSTRAINT fk_jav_category_jav      FOREIGN KEY (jav_id)      REFERENCES jav (id)      ON DELETE CASCADE,
  CONSTRAINT fk_jav_category_category FOREIGN KEY (category_id) REFERENCES category (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS jav_idol (
  jav_id  INT UNSIGNED NOT NULL,
  idol_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (jav_id, idol_id),
  KEY ix_jav_idol_idol (idol_id),
  CONSTRAINT fk_jav_idol_jav  FOREIGN KEY (jav_id)  REFERENCES jav (id)  ON DELETE CASCADE,
  CONSTRAINT fk_jav_idol_idol FOREIGN KEY (idol_id) REFERENCES idol (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- One row per page view (javs/getjavbycode); used by the weekly top.
CREATE TABLE IF NOT EXISTS jav_view (
  id       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  jav_id   INT UNSIGNED NOT NULL,
  creation DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_jav_view_creation (creation, jav_id),
  CONSTRAINT fk_jav_view_jav FOREIGN KEY (jav_id) REFERENCES jav (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- What the scheduled scripts (bunny-sync, jav-metadata, jav-posters) did and what needs a person.
-- One row per distinct message, see scripts/sync-log.js. Times are UTC on the VPS.
CREATE TABLE IF NOT EXISTS sync_log (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  source      VARCHAR(20)  NOT NULL,
  level       ENUM('info', 'warning', 'error') NOT NULL,
  code        VARCHAR(50)  NOT NULL DEFAULT '',
  message     VARCHAR(500) NOT NULL,
  times       INT UNSIGNED NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sync_log_message (source, code, message),
  KEY ix_sync_log_pending (resolved_at, level)
) ENGINE=InnoDB;
