<?php
declare(strict_types=1);

class NotesNoteStorageException extends RuntimeException
{
}

function notes_write_transaction(mysqli $conn, callable $write): mixed
{
    if (!$conn->begin_transaction()) {
        throw new NotesNoteStorageException('Could not start note transaction.');
    }

    try {
        $result = $write();
        if (!$conn->commit()) {
            throw new NotesNoteStorageException('Could not commit note transaction.');
        }
        return $result;
    } catch (Throwable $error) {
        try {
            if (!$conn->rollback()) {
                error_log('Notes transaction rollback failed: ' . $conn->error);
            }
        } catch (Throwable $rollbackError) {
            error_log('Notes transaction rollback failed: ' . $rollbackError->getMessage());
        }
        throw $error;
    }
}
