-- Placeholder data for local development. Safe to re-run (uses INSERT IGNORE).
USE jav;

INSERT IGNORE INTO category (id, name) VALUES
  (1, 'Drama'), (2, 'Romance'), (3, 'Comedy'), (4, 'School'), (5, 'Office'), (6, 'Outdoor');

INSERT IGNORE INTO idol (id, name, poster, hide) VALUES
  (1, 'Sample Idol A', 'https://placehold.co/300x400?text=Idol+A', 0),
  (2, 'Sample Idol B', 'https://placehold.co/300x400?text=Idol+B', 0),
  (3, 'Sample Idol C', 'https://placehold.co/300x400?text=Idol+C', 0);

INSERT IGNORE INTO jav (id, code, title, release_date, video, static, preview, poster, vtt, hide) VALUES
  (1, 'TEST-001', 'Sample title one',   '2024-01-10', '', '', '', 'https://placehold.co/800x540?text=TEST-001', '', 0),
  (2, 'TEST-002', 'Sample title two',   '2024-02-14', '', '', '', 'https://placehold.co/800x540?text=TEST-002', '', 0),
  (3, 'TEST-003', 'Sample title three', '2024-03-20', '', '', '', 'https://placehold.co/800x540?text=TEST-003', '', 0),
  (4, 'TEST-004', 'Sample title four',  '2024-04-05', '', '', '', 'https://placehold.co/800x540?text=TEST-004', '', 0),
  (5, 'TEST-005', 'Sample title five',  '2024-05-18', '', '', '', 'https://placehold.co/800x540?text=TEST-005', '', 0),
  (6, 'TEST-006', 'Hidden sample',      '2024-06-01', '', '', '', 'https://placehold.co/800x540?text=TEST-006', '', 1);

INSERT IGNORE INTO jav_category (jav_id, category_id) VALUES
  (1, 1), (1, 2), (2, 3), (2, 4), (3, 5), (3, 1), (4, 6), (4, 2), (5, 1), (5, 4), (6, 3);

INSERT IGNORE INTO jav_idol (jav_id, idol_id) VALUES
  (1, 1), (2, 2), (3, 3), (4, 1), (5, 2), (6, 3);

-- A few views in the current week so the weekly top has data.
INSERT INTO jav_view (jav_id, creation)
SELECT v.jav_id, NOW()
FROM (SELECT 1 AS jav_id UNION ALL SELECT 1 UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 2 UNION ALL SELECT 3) v
WHERE NOT EXISTS (SELECT 1 FROM jav_view);
