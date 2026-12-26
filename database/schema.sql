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

SET NAMES utf8mb4; -- this file has Japanese text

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

-- uq_idol_name ignores case and accents but not spaces: "Mikami  Yua " is saved as "Mikami Yua",
-- whoever writes the row, so that it cannot be a second idol.
CREATE TRIGGER IF NOT EXISTS trg_idol_name_before_insert BEFORE INSERT ON idol
  FOR EACH ROW SET NEW.name = TRIM(REGEXP_REPLACE(NEW.name, '[[:space:]]+', ' '));

CREATE TRIGGER IF NOT EXISTS trg_idol_name_before_update BEFORE UPDATE ON idol
  FOR EACH ROW SET NEW.name = TRIM(REGEXP_REPLACE(NEW.name, '[[:space:]]+', ' '));

CREATE TABLE IF NOT EXISTS jav (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code         VARCHAR(50)  NOT NULL,
  title        VARCHAR(500) NULL,
  release_date DATE         NULL,
  video        VARCHAR(500) NULL,
  poster       VARCHAR(500) NULL,
  preview      VARCHAR(500) NULL, -- URL of the short clip
  hide         TINYINT(1)   NOT NULL DEFAULT 1,
  reviewed     TINYINT(1)   NOT NULL DEFAULT 0, -- 1 = checked by hand: not in incomplete_video
  PRIMARY KEY (id),
  UNIQUE KEY uq_jav_code (code),
  KEY ix_jav_hide_release (hide, release_date)
) ENGINE=InnoDB;

-- For the databases created before the column existed (MySQL has no ADD COLUMN IF NOT EXISTS).
SET @add_preview = IF(
  EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'jav' AND table_name = 'jav' AND column_name = 'preview'),
  'DO 0',
  'ALTER TABLE jav ADD COLUMN preview VARCHAR(500) NULL AFTER poster'
);
PREPARE add_preview FROM @add_preview;
EXECUTE add_preview;
DEALLOCATE PREPARE add_preview;

SET @add_reviewed = IF(
  EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'jav' AND table_name = 'jav' AND column_name = 'reviewed'),
  'DO 0',
  'ALTER TABLE jav ADD COLUMN reviewed TINYINT(1) NOT NULL DEFAULT 0 AFTER hide'
);
PREPARE add_reviewed FROM @add_reviewed;
EXECUTE add_reviewed;
DEALLOCATE PREPARE add_reviewed;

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

-- One row per view counted by the website (javs/addview); used by the weekly top.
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

-- Words that keep a video out of the automatic titles, categories and posters until a person
-- decides (scripts/blocked-words.js). `kind` is where the word is looked for: the English title,
-- the Japanese title or the Japanese name of a category (whole). `allowed` = 1 is an exception: it
-- excuses the blocked words inside it, as "college student" does with "student".
-- `only_preview` = 1 only keeps the video without preview clip (scripts/jav-previews.js); its
-- categories are the names in `category`.
CREATE TABLE IF NOT EXISTS blocked_word (
  id      INT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind    ENUM('title_en', 'title_ja', 'category') NOT NULL,
  word    VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  allowed TINYINT(1)   NOT NULL DEFAULT 0,
  only_preview TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_blocked_word (kind, word)
) ENGINE=InnoDB;

-- The initial words, only into an empty table: later changes are made in the table and stay.
INSERT INTO blocked_word (kind, word, allowed)
SELECT * FROM (
  VALUES
    ROW('category', '女子校生', 0), ROW('category', 'セーラー服', 0), ROW('category', '学生服', 0), ROW('category', '学園もの', 0),
    ROW('category', '競泳・スクール水着', 0), ROW('category', '体操着・ブルマ', 0), ROW('category', 'その他学生', 0), ROW('category', 'ショタ', 0),
    ROW('category', 'ミニ系', 0), ROW('category', 'ロリ系', 0),
    ROW('title_en', 'school*', 0), ROW('title_en', 'student', 0), ROW('title_en', 'students', 0), ROW('title_en', 'pupil', 0), ROW('title_en', 'pupils', 0),
    ROW('title_en', 'freshman', 0), ROW('title_en', 'freshmen', 0), ROW('title_en', 'j-kei', 0), ROW('title_en', 'jk', 0), ROW('title_en', 'teen*', 0),
    ROW('title_en', 'under-age*', 0), ROW('title_en', 'minor', 0), ROW('title_en', 'minors', 0), ROW('title_en', 'loli*', 0),
    ROW('title_en', 'shota*', 0), ROW('title_en', 'niece', 0), ROW('title_en', 'nieces', 0), ROW('title_en', 'nephew', 0), ROW('title_en', 'nephews', 0), ROW('title_en', 'child*', 0),
    ROW('title_en', 'kid', 0), ROW('title_en', 'kids', 0), ROW('title_en', 'little girl', 0),
    ROW('title_en', 'little girls', 0), ROW('title_en', 'little boy', 0), ROW('title_en', 'little boys', 0),
    ROW('title_en', 'little sister', 0), ROW('title_en', 'little sisters', 0), ROW('title_en', 'little brother', 0),
    ROW('title_en', 'little brothers', 0), ROW('title_en', 'young girl', 0), ROW('title_en', 'young girls', 0),
    ROW('title_en', 'young boy', 0), ROW('title_en', 'young boys', 0), ROW('title_en', 'young sister', 0),
    ROW('title_en', 'young sisters', 0), ROW('title_en', 'young brother', 0), ROW('title_en', 'young brothers', 0),
    ROW('title_en', 'small girl', 0), ROW('title_en', 'small girls', 0), ROW('title_en', 'small boy', 0),
    ROW('title_en', 'small boys', 0), ROW('title_en', 'small sister', 0), ROW('title_en', 'small sisters', 0),
    ROW('title_en', 'small brother', 0), ROW('title_en', 'small brothers', 0), ROW('title_en', '10 year old', 0),
    ROW('title_en', '10 years old', 0), ROW('title_en', '11 year old', 0), ROW('title_en', '11 years old', 0),
    ROW('title_en', '12 year old', 0), ROW('title_en', '12 years old', 0), ROW('title_en', '13 year old', 0),
    ROW('title_en', '13 years old', 0), ROW('title_en', '14 year old', 0), ROW('title_en', '14 years old', 0),
    ROW('title_en', '15 year old', 0), ROW('title_en', '15 years old', 0), ROW('title_en', '16 year old', 0),
    ROW('title_en', '16 years old', 0), ROW('title_en', '17 year old', 0), ROW('title_en', '17 years old', 0),
    ROW('title_en', 'college student', 1), ROW('title_en', 'college students', 1),
    ROW('title_en', 'university student', 1), ROW('title_en', 'university students', 1),
    ROW('title_ja', '女子?校', 0), ROW('title_ja', '女子?高', 0), ROW('title_ja', '女子?●', 0), ROW('title_ja', '女子?○', 0),
    ROW('title_ja', '女子?〇', 0), ROW('title_ja', '●生', 0), ROW('title_ja', '○生', 0), ROW('title_ja', '〇生', 0),
    ROW('title_ja', '女子中', 0), ROW('title_ja', '学生', 0), ROW('title_ja', '生徒', 0), ROW('title_ja', '教え子', 0),
    ROW('title_ja', '制服美少女', 0), ROW('title_ja', 'スク水', 0), ROW('title_ja', 'JK', 0), ROW('title_ja', 'JC', 0),
    ROW('title_ja', 'J系', 0), ROW('title_ja', 'ロリ', 0), ROW('title_ja', 'ショタ', 0), ROW('title_ja', '姪', 0),
    ROW('title_ja', '幼い', 0), ROW('title_ja', '少女', 0),
    ROW('title_ja', '女子大生', 1), ROW('title_ja', '大学生', 1), ROW('title_ja', '学生寮', 1), ROW('title_ja', '美少女', 1),
    ROW('title_ja', '少女漫画', 1)
) AS initial (kind, word, allowed)
WHERE NOT EXISTS (SELECT 1 FROM blocked_word);

-- For the databases created before the column existed (see `preview` above).
SET @add_only_preview = IF(
  EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'jav' AND table_name = 'blocked_word' AND column_name = 'only_preview'),
  'DO 0',
  'ALTER TABLE blocked_word ADD COLUMN only_preview TINYINT(1) NOT NULL DEFAULT 0 AFTER allowed'
);
PREPARE add_only_preview FROM @add_only_preview;
EXECUTE add_only_preview;
DEALLOCATE PREPARE add_only_preview;

-- The words only for the previews, if there are none yet. A word already in the table stays as it is.
INSERT INTO blocked_word (kind, word, only_preview)
SELECT kind, word, 1 FROM (
  VALUES
    ROW('category', 'Abuse'), ROW('category', 'Adopted Daughter'), ROW('category', 'Bloomers'),
    ROW('category', 'Chikan'), ROW('category', 'Confinement'), ROW('category', 'Drugged'),
    ROW('category', 'Drunk'), ROW('category', 'Female Teacher'), ROW('category', 'Forced'),
    ROW('category', 'Incest'), ROW('category', 'Little Sister'), ROW('category', 'Molester'),
    ROW('category', 'Mother'), ROW('category', 'School Girls'), ROW('category', 'Uniform'),
    ROW('category', 'Very Small Girl'), ROW('title_en', 'classroom'), ROW('title_en', 'homeroom'),
    ROW('title_en', 'classmate'), ROW('title_en', 'classmates'), ROW('title_en', 'class'),
    ROW('title_en', 'teacher'), ROW('title_en', 'teachers'), ROW('title_en', 'tutor'),
    ROW('title_en', 'tutors'), ROW('title_en', 'upperclass*'), ROW('title_en', 'club'),
    ROW('title_en', 'coach'), ROW('title_en', 'teen'), ROW('title_en', 'teens'), ROW('title_en', 'teenage*'),
    ROW('title_en', 'loli'), ROW('title_en', 'lolis'), ROW('title_en', 'lolita'), ROW('title_en', 'lita'),
    ROW('title_en', 'brat'), ROW('title_en', 'brats'), ROW('title_en', 'bratty'), ROW('title_en', 'innocent'),
    ROW('title_en', 'naive'), ROW('title_en', 'uniform'), ROW('title_en', 'cheerleader'),
    ROW('title_en', 'cheerleaders'), ROW('title_en', 'virgin*'), ROW('title_en', 'youth*'),
    ROW('title_en', 'tiny'), ROW('title_en', 'young lady'), ROW('title_en', 'young ladies'),
    ROW('title_en', 'stepsister*'), ROW('title_en', 'stepbrother*'), ROW('title_en', 'stepmother*'),
    ROW('title_en', 'stepmom*'), ROW('title_en', 'stepfather*'), ROW('title_en', 'stepdad*'),
    ROW('title_en', 'stepson*'), ROW('title_en', 'stepdaughter*'), ROW('title_en', 'step-sister*'),
    ROW('title_en', 'step-brother*'), ROW('title_en', 'step-mother*'), ROW('title_en', 'step-mom*'),
    ROW('title_en', 'step-father*'), ROW('title_en', 'step-dad*'), ROW('title_en', 'step-son*'),
    ROW('title_en', 'step-daughter*'), ROW('title_en', 'daughter'), ROW('title_en', 'daughters'),
    ROW('title_en', 'son'), ROW('title_en', 'sons'), ROW('title_en', 'father'), ROW('title_en', 'fathers'),
    ROW('title_en', 'mother'), ROW('title_en', 'mothers'), ROW('title_en', 'dad'), ROW('title_en', 'mom'),
    ROW('title_en', 'sister'), ROW('title_en', 'sisters'), ROW('title_en', 'brother'),
    ROW('title_en', 'brothers'), ROW('title_en', 'grandfather'), ROW('title_en', 'grandmother'),
    ROW('title_en', 'granddaughter'), ROW('title_en', 'grandson'), ROW('title_en', 'uncle'),
    ROW('title_en', 'uncles'), ROW('title_en', 'aunt'), ROW('title_en', 'aunts'), ROW('title_en', 'cousin'),
    ROW('title_en', 'cousins'), ROW('title_en', 'incest*'), ROW('title_en', 'family'), ROW('title_en', 'rape'),
    ROW('title_en', 'raped'), ROW('title_en', 'rapes'), ROW('title_en', 'raping'), ROW('title_en', 'rapist'),
    ROW('title_en', 'assault*'), ROW('title_en', 'molest*'), ROW('title_en', 'grope'),
    ROW('title_en', 'gropes'), ROW('title_en', 'groped'), ROW('title_en', 'groping'), ROW('title_en', 'force'),
    ROW('title_en', 'forced'), ROW('title_en', 'forcing'), ROW('title_en', 'harass*'),
    ROW('title_en', 'abus*'), ROW('title_en', 'bully'), ROW('title_en', 'bullied'),
    ROW('title_en', 'bullying'), ROW('title_en', 'slave'), ROW('title_en', 'slaves'), ROW('title_en', 'drug*'),
    ROW('title_en', 'aphrodisiac'), ROW('title_en', 'aphrodisiacs'), ROW('title_en', 'drunk'),
    ROW('title_en', 'unconscious'), ROW('title_en', 'asleep'), ROW('title_en', 'sleep'),
    ROW('title_en', 'crying'), ROW('title_en', 'blackmail*'), ROW('title_en', 'threat*'),
    ROW('title_en', 'torture*'), ROW('title_en', 'revenge'), ROW('title_en', 'punish*'),
    ROW('title_en', 'confine*'), ROW('title_en', 'defile'), ROW('title_en', 'defiled'),
    ROW('title_en', 'hypno*'), ROW('title_en', 'passed out'), ROW('title_en', 'against her will'),
    ROW('title_ja', '女子?中'), ROW('title_ja', '教師'), ROW('title_ja', '先生'), ROW('title_ja', '学園'),
    ROW('title_ja', '学校'), ROW('title_ja', '制服'), ROW('title_ja', '幼'), ROW('title_ja', '部活'),
    ROW('title_ja', '青春'), ROW('title_ja', '処女'), ROW('title_ja', '童貞'), ROW('title_ja', '義理'),
    ROW('title_ja', '義父'), ROW('title_ja', '義母'), ROW('title_ja', '義兄'), ROW('title_ja', '義姉'),
    ROW('title_ja', '義弟'), ROW('title_ja', '義妹'), ROW('title_ja', '義娘'), ROW('title_ja', '義息'),
    ROW('title_ja', '近親'), ROW('title_ja', '父'), ROW('title_ja', '母'), ROW('title_ja', '兄'),
    ROW('title_ja', '姉'), ROW('title_ja', '弟'), ROW('title_ja', '妹'), ROW('title_ja', '娘'),
    ROW('title_ja', '甥'), ROW('title_ja', '息子'), ROW('title_ja', '叔'), ROW('title_ja', '伯'),
    ROW('title_ja', '犯し'), ROW('title_ja', '犯さ'), ROW('title_ja', '犯す'), ROW('title_ja', '犯せ'),
    ROW('title_ja', 'レ?プ'), ROW('title_ja', '強姦'), ROW('title_ja', '輪姦'), ROW('title_ja', '痴漢'),
    ROW('title_ja', '無理やり'), ROW('title_ja', '無理矢理'), ROW('title_ja', '嫌が'), ROW('title_ja', '制裁'),
    ROW('title_ja', '脅'), ROW('title_ja', '監禁'), ROW('title_ja', '凌辱'), ROW('title_ja', '陵辱'),
    ROW('title_ja', '媚薬'), ROW('title_ja', '睡眠'), ROW('title_ja', '昏睡'), ROW('title_ja', '泥酔'),
    ROW('title_ja', '奴隷'), ROW('title_ja', 'いいなり'), ROW('title_ja', '拘束')
) AS initial (kind, word)
WHERE NOT EXISTS (SELECT 1 FROM (SELECT only_preview FROM blocked_word) existing WHERE only_preview = 1)
  AND NOT EXISTS (SELECT 1 FROM (SELECT kind AS k, word AS w FROM blocked_word) same WHERE k = initial.kind AND w = initial.word COLLATE utf8mb4_bin);

-- Videos that a person has reviewed and that skip blocked_word: one row per code.
CREATE TABLE IF NOT EXISTS approved_video (
  code       VARCHAR(50) NOT NULL,
  created_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (code)
) ENGINE=InnoDB;

-- Former names of the categories and idols renamed by an administrator (services/admin-names.js):
-- the scheduled scripts take them for the current one instead of creating them again.
CREATE TABLE IF NOT EXISTS category_alias (
  name        VARCHAR(100) NOT NULL,
  category_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (name),
  CONSTRAINT fk_category_alias_category FOREIGN KEY (category_id) REFERENCES category (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS idol_alias (
  name    VARCHAR(150) NOT NULL,
  idol_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (name),
  CONSTRAINT fk_idol_alias_idol FOREIGN KEY (idol_id) REFERENCES idol (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Who can log in to the website to manage the catalogue (npm run admin:user). services/admin.js
-- makes the hashes: scrypt for the password, SHA-256 for the token of each session.
CREATE TABLE IF NOT EXISTS admin_user (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username      VARCHAR(50)  NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admin_user_username (username)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS admin_session (
  token_hash    BINARY(32)   NOT NULL,
  admin_user_id INT UNSIGNED NOT NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at    DATETIME     NOT NULL,
  PRIMARY KEY (token_hash),
  KEY ix_admin_session_expires (expires_at),
  CONSTRAINT fk_admin_session_user FOREIGN KEY (admin_user_id) REFERENCES admin_user (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- The videos that still miss something, what and why, to follow them up, without those that a
-- person has already checked (jav.reviewed = 1). It is a view: always up to date. `reason` and
-- `last_check` come from the open warnings of the scheduled scripts.
CREATE OR REPLACE VIEW incomplete_video AS
SELECT v.code, v.status, v.reviewed, v.missing,
  COALESCE(w.reason, IF(v.missing = 'idol', 'r18.dev does not name the idol', 'waiting for r18.dev')) AS reason,
  w.since, w.last_check
FROM (
  SELECT j.code, IF(j.hide, 'hidden', 'published') AS status, j.reviewed,
    CONCAT_WS(', ',
      IF(COALESCE(j.title, '') = '', 'title', NULL),
      IF(j.release_date IS NULL, 'release date', NULL),
      IF(EXISTS (SELECT 1 FROM jav_idol ji JOIN idol i ON i.id = ji.idol_id
        WHERE ji.jav_id = j.id AND i.name <> 'Unknown/Amateur'), NULL, 'idol'),
      IF(EXISTS (SELECT 1 FROM jav_category jc WHERE jc.jav_id = j.id), NULL, 'categories'),
      IF(COALESCE(j.poster, '') = '', 'poster', NULL)
    ) AS missing
  FROM jav j
  WHERE j.reviewed = 0
) v
LEFT JOIN (
  SELECT code,
    GROUP_CONCAT(DISTINCT CASE
      WHEN message LIKE '%: blocked word %' THEN CONCAT('blocked word ', SUBSTRING_INDEX(message, ': blocked word ', -1))
      WHEN message LIKE 'not found in r18.dev%' THEN 'not in r18.dev'
      WHEN message LIKE 'create the idol %' THEN SUBSTRING_INDEX(message, ' and she will', 1)
      ELSE message
    END ORDER BY id SEPARATOR '; ') AS reason,
    MIN(created_at) AS since, MAX(updated_at) AS last_check
  FROM sync_log
  WHERE source IN ('metadata', 'posters') AND level = 'warning' AND resolved_at IS NULL AND code <> ''
  GROUP BY code
) w ON w.code = v.code
WHERE v.missing <> '';
