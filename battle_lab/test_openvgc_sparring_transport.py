"""Mailbox regression without OpenVGC/Torch. Run on Windows or Linux."""
import json
from pathlib import Path
import tempfile
import unittest

from battle_lab.openvgc_sparring_transport import (
    command_path, publish_command, read_command, retry_locked,
)


def writer(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data), encoding="utf-8")
    tmp.replace(path)


def reader(path):
    return json.loads(path.read_text(encoding="utf-8"))


class MailboxTest(unittest.TestCase):
    def test_numbered_commands_are_immutable(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            self.assertIsNone(read_command(folder, 0, reader))
            publish_command(folder, 0, {"id": "a"}, writer)
            self.assertEqual(read_command(folder, 0, reader), {"id": "a"})
            self.assertIsNone(read_command(folder, 1, reader))
            publish_command(folder, 1, {"id": "b"}, writer)
            self.assertEqual(read_command(folder, 1, reader), {"id": "b"})
            self.assertEqual(reader(command_path(folder, 0)), {"id": "a"})
            with self.assertRaises(RuntimeError):
                publish_command(folder, 0, {"id": "c"}, writer)

    def test_windows_read_lock_then_success(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            publish_command(folder, 0, {"id": "a"}, writer)
            attempts = []
            def locked(path):
                attempts.append(path)
                if len(attempts) <= 3:
                    raise PermissionError(13, "sharing violation")
                return reader(path)
            self.assertEqual(read_command(folder, 0, locked), {"id": "a"})
            self.assertEqual(len(attempts), 4)

    def test_windows_write_lock_then_success(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            attempts = []
            def locked(path, data):
                attempts.append(path)
                if len(attempts) <= 3:
                    raise PermissionError(13, "sharing violation")
                writer(path, data)
            publish_command(folder, 0, {"id": "a"}, locked)
            self.assertEqual(read_command(folder, 0, reader), {"id": "a"})
            self.assertEqual(len(attempts), 4)

    def test_persistent_lock_and_corrupt_json_are_not_hidden(self):
        def blocked():
            raise PermissionError(13, "persistent lock")
        with self.assertRaises(PermissionError):
            retry_locked(blocked, timeout=0)
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            command_path(folder, 0).write_text("{", encoding="utf-8")
            with self.assertRaises(json.JSONDecodeError):
                read_command(folder, 0, reader)


if __name__ == "__main__":
    unittest.main()
