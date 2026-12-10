"""Sparring mailbox: immutable numbered commands, bounded Windows lock retries.

The API is the sole writer of commands; the worker consumes them in order.
A command is published atomically by the caller's JSON writer and never replaced
after publication. State snapshots are still atomic and revision-checked.
"""
import time

LOCK_TIMEOUT = 5.0
LOCK_INTERVAL = 0.025


def retry_locked(operation, *, timeout=LOCK_TIMEOUT, interval=LOCK_INTERVAL):
    """Retry transient sharing violations only; propagate persistent failures."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            return operation()
        except PermissionError:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise
            time.sleep(min(interval, remaining))


def command_path(folder, sequence):
    if type(sequence) is not int or sequence < 0:
        raise ValueError("Invalid mailbox sequence")
    return folder / f"command-{sequence:08d}.json"


def publish_command(folder, sequence, data, writer):
    path = command_path(folder, sequence)
    if path.exists():
        raise RuntimeError("Mailbox command already published")
    retry_locked(lambda: writer(path, data))


def read_command(folder, sequence, reader):
    """Read only the next command; missing file means idle, never EOF/error."""
    path = command_path(folder, sequence)
    try:
        return retry_locked(lambda: reader(path))
    except FileNotFoundError:
        return None
