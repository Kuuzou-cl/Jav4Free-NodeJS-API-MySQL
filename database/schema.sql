-- Jav4Free database schema (MySQL 8).
-- The API queries tables as `jav.<table>`, so the schema must be named `jav`.
--
-- Join tables (jav_category, jav_idol, user_*_favorite) intentionally have no `id`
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

-- user and user_*_favorite are kept, but the API no longer uses them.
CREATE TABLE IF NOT EXISTS user (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  email      VARCHAR(255) NOT NULL,
  pswd       VARBINARY(255) NOT NULL,
  admin      TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_email (email)
) ENGINE=InnoDB;

-- The composite primary key makes a duplicate favorite fail ("Already added").
CREATE TABLE IF NOT EXISTS user_jav_favorite (
  user_id INT UNSIGNED NOT NULL,
  jav_id  INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, jav_id),
  KEY ix_user_jav_favorite_jav (jav_id),
  CONSTRAINT fk_ujf_user FOREIGN KEY (user_id) REFERENCES user (id) ON DELETE CASCADE,
  CONSTRAINT fk_ujf_jav  FOREIGN KEY (jav_id)  REFERENCES jav (id)  ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_idol_favorite (
  user_id INT UNSIGNED NOT NULL,
  idol_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, idol_id),
  KEY ix_user_idol_favorite_idol (idol_id),
  CONSTRAINT fk_uif_user FOREIGN KEY (user_id) REFERENCES user (id) ON DELETE CASCADE,
  CONSTRAINT fk_uif_idol FOREIGN KEY (idol_id) REFERENCES idol (id) ON DELETE CASCADE
) ENGINE=InnoDB;
