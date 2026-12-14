-- Placeholder data for local development. Safe to re-run (uses INSERT IGNORE).
USE jav;

INSERT IGNORE INTO category (id, name) VALUES
  (1,'Solowork'), (2,'Big Tits'), (3,'Documentary'), (4,'Censored'), (5,'Model'), (6,'Creampie'),
  (7,'Beautiful Girl'), (8,'Slut'), (9,'Slender'), (10,'Petite'), (11,'Submissive Men'), (12,'Shaved'),
  (13,'Small Tits'), (14,'Lolicon'), (15,'POV'), (16,'Office Lady'), (17,'Pantyhose'), (18,'Cuckold'),
  (19,'Bath'), (20,'Netorare'), (21,'Cheating'), (22,'Drunk'), (23,'3P, 4P'), (24,'Hardcore'),
  (25,'Gal'), (26,'Promiscuity'), (27,'Tanned'), (28,'Cowgirl'), (29,'Abuse'), (30,'Drama'),
  (31,'Confinement'), (32,'Drugged'), (33,'Married Woman'), (34,'Lotion'), (35,'Cosplay'), (36,'Restraint'),
  (37,'Mature Woman'), (38,'School Girls'), (39,'Forced'), (40,'Female Teacher'), (41,'Titty Fuck'), (42,'Facial'),
  (43,'Squirting'), (44,'Blowjob'), (45,'Sweat'), (46,'Fan Appreciation'), (47,'Lingerie'), (48,'Huge Butt'),
  (49,'Female Boss'), (50,'Older Sister'), (51,'Molester'), (52,'Chikan'), (53,'Incest'), (54,'Deep Throating'),
  (55,'Very Small Girl'), (56,'Adopted Daughter'), (57,'Little Sister'), (58,'Lesbian'), (59,'Amateur'), (60,'Female College Student'),
  (61,'Tsundere'), (62,'Widow'), (63,'Uniform'), (64,'Mother'), (65,'Nampa'), (66,'Prostitute'),
  (67,'Bukkake'), (68,'Gangbang'), (69,'Hot Spring'), (70,'SM'), (71,'Huge Cock'), (72,'Bloomers'),
  (73,'Black Actor'), (74,'BBC'), (75,'Anal'), (76,'Shotacon'), (77,'Stewardess'), (78,'Transsexual'),
  (79,'Outdoors'), (80,'Debut Production'), (81,'Nurse');

INSERT IGNORE INTO jav (id, code, title, release_date, video, static, preview, poster, vtt, hide) VALUES
  (1, 'TEST-001', 'Sample title one',   '2024-01-10', '', '', '', 'https://placehold.co/800x540?text=TEST-001', '', 0),
  (2, 'TEST-002', 'Sample title two',   '2024-02-14', '', '', '', 'https://placehold.co/800x540?text=TEST-002', '', 0),
  (3, 'TEST-003', 'Sample title three', '2024-03-20', '', '', '', 'https://placehold.co/800x540?text=TEST-003', '', 0),
  (4, 'TEST-004', 'Sample title four',  '2024-04-05', '', '', '', 'https://placehold.co/800x540?text=TEST-004', '', 0),
  (5, 'TEST-005', 'Sample title five',  '2024-05-18', '', '', '', 'https://placehold.co/800x540?text=TEST-005', '', 0),
  (6, 'TEST-006', 'Hidden sample',      '2024-06-01', '', '', '', 'https://placehold.co/800x540?text=TEST-006', '', 1);

INSERT IGNORE INTO jav_category (jav_id, category_id) VALUES
  (1, 1), (1, 2), (2, 3), (2, 4), (3, 5), (3, 1), (4, 6), (4, 2), (5, 1), (5, 4), (6, 3);

-- A few views in the current week so the weekly top has data.
INSERT INTO jav_view (jav_id, creation)
SELECT v.jav_id, NOW()
FROM (SELECT 1 AS jav_id UNION ALL SELECT 1 UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 2 UNION ALL SELECT 3) v
WHERE NOT EXISTS (SELECT 1 FROM jav_view);
