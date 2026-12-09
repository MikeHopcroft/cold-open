CREATE DATABASE predicate_repro;
USE predicate_repro;
CREATE TABLE entry (entry_id INT PRIMARY KEY, node_id INT NOT NULL, text_value TEXT);
INSERT INTO entry VALUES (1, 1, 'Original.'), (2, 2, 'Unrelated.');
CALL DOLT_ADD('.');
CALL DOLT_COMMIT('-m', 'Seed', '--author', 'Repro <repro@example.invalid>');
SET @seed = DOLT_HASHOF('HEAD');
UPDATE entry SET text_value = 'Main edit.' WHERE entry_id = 2;
CALL DOLT_ADD('.');
CALL DOLT_COMMIT('-m', 'Main edit', '--author', 'Repro <repro@example.invalid>');
SET @main = DOLT_HASHOF('HEAD');
CALL DOLT_CHECKOUT('-b', 'side', @seed);
UPDATE entry SET text_value = 'Side edit.' WHERE entry_id = 1;
CALL DOLT_ADD('.');
CALL DOLT_COMMIT('-m', 'Side edit', '--author', 'Repro <repro@example.invalid>');
SET @side = DOLT_HASHOF('HEAD');
CALL DOLT_CHECKOUT('main');
CALL DOLT_MERGE('side', '-m', 'Merge side', '--author=Repro <repro@example.invalid>');
SET @merge = DOLT_HASHOF('HEAD');
SELECT from_commit, to_commit, from_entry_id, to_entry_id, from_text_value, to_text_value, diff_type
FROM dolt_diff_entry WHERE (from_node_id = 1 OR to_node_id = 1);
SELECT from_commit, to_commit, from_entry_id, to_entry_id, from_text_value, to_text_value, diff_type
FROM dolt_diff_entry WHERE (from_node_id = 1 OR to_node_id = 1)
AND to_commit IN (@seed, @main, @side, @merge);
