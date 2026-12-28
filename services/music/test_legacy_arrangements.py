"""Recover piano and guitar jobs from before the arrangement adapter."""
from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import shutil

import mido

import piano_arrangement
import reorchestration
from project import Project, save_json
from studio_paths import VALIDATION
from test_project_storage import fixture


class LegacyArrangementTests(TestCase):
    def test_recover_piano_then_guitar_without_overwriting_the_mix(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / 'data'
            project = fixture(data)
            piano = root / 'arrangement-jobs' / 'old-piano'
            guitar = root / 'arrangement-jobs' / 'old-guitar'
            piano.mkdir(parents=True)
            guitar.mkdir()
            analysis = {
                'range': [0, 2], 'tempo_estimate': 120, 'beat_phase_seconds': 0,
                'key_hypothesis': 'C major',
                'chords': [{'chord': 'C', 'pitch_classes': [0, 4, 7], 'root': 0,
                            'quality': 'major', 'start': 0, 'end': 2}],
            }
            save_json(piano / 'analysis.json', analysis)

            def synthesize(args, **kwargs):
                # Only the optional FluidSynth process is replaced. Read the actual MIDI.
                self.assertEqual(Path(args[0]).stem, 'fluidsynth')
                self.assertEqual(Path(args[-2]), VALIDATION / 'instrument-generaluser/GeneralUser-GS.sf2')
                self.assertTrue(any(msg.type == 'note_on' for msg in mido.MidiFile(args[-1])))
                shutil.copyfile(data / 'other.wav', args[args.index('-F') + 1])
                return CompletedProcess(args, 0)

            with patch('subprocess.run', side_effect=synthesize), patch.object(reorchestration, 'ROOT', root):
                before = project.file.read_bytes()
                result = piano_arrangement.render(data, analysis, piano)
                self.assertEqual(project.file.read_bytes(), before)
                save_json(piano / 'state.json', {'stage': 'ready', 'project_id': project.state['id'],
                                                'result': result})
                source = result['track']
                project = Project(data)
                project.apply({'type': 'add_part', 'track_id': source['id']}, 'manual', project.state['revision'])
                state = {'source_track_id': source['id'], 'source_track_sha256': source['sha256'],
                         'source_track_state': project.state['tracks'][source['id']],
                         'start_seconds': 0, 'end_seconds': 2}
                before = project.file.read_bytes()
                candidate = reorchestration.render(data, state, guitar)
                self.assertEqual(project.file.read_bytes(), before)
                self.assertEqual(candidate['track']['replaces_track_id'], source['id'])
                self.assertEqual(candidate['musical_acceptance'], 'pending_human_listening')
                self.assertIn(candidate['track']['id'], Project(data).audio)
