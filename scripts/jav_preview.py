"""Genera un preview corto y sin audio de cada video de una carpeta.

8 extractos de 2,5 s repartidos entre el 10 % y el 90 % del video (20 s en total),
480 px de ancho, H.264 y +faststart. Los videos cortos llevan menos extractos.

    python jav_preview.py                          todos los de INPUT
    python jav_preview.py --only ABC-123 ABC-124   solo esos codigos
    python jav_preview.py --overwrite              rehace los que ya existen
    python jav_preview.py --input D:\\videos --output D:\\previews
    python jav_preview.py --input D:\\videos\\ABC-123.mp4   un solo video

bunny-stream-upload.js lo ejecuta con cada video que termina de subir.

Necesita ffmpeg y ffprobe en el PATH. No modifica los videos originales.
"""
import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

INPUT = Path(r'D:\J4F\Pending')
OUTPUT = Path(r'D:\J4F\Previews')

CLIPS = 8
CLIP_SECONDS = 2.5
WIDTH = 480
FPS = 24
CRF = 28
START, END = 0.10, 0.90  # parte del video de la que salen los extractos

EXTENSIONS = {'.mp4', '.mkv', '.mov', '.avi', '.wmv', '.m4v', '.webm'}
# Marcas de version despues del codigo: "MIAA-937-C_GG5" -> "MIAA-937"
VERSION = re.compile(r'(-\d{2,}[A-Z]?)(-U?C)?(-LTX|_GG5|_UNCENSORED)?$')
# Lo que dice ffmpeg cuando falta parte del archivo, p. ej. una descarga a medias
DAMAGED = re.compile(r'invalid nal unit|invalid data found|error splitting|partial file', re.I)


def code_of(file):
    """"4k688.com@DVAJ-765.mp4" -> "DVAJ-765"."""
    return VERSION.sub(r'\1', file.stem.split('@')[-1].strip().upper())


def run(command):
    return subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True,
                          text=True, encoding='utf-8', errors='replace')


def duration_of(file):
    result = run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                  '-of', 'default=noprint_wrappers=1:nokey=1', str(file)])
    try:
        return float(result.stdout)
    except ValueError:
        raise RuntimeError('ffprobe no puede leer la duracion') from None


def clip_starts(duration):
    """Segundo en el que empieza cada extracto; nunca se solapan."""
    first, span = duration * START, duration * (END - START)
    count = min(CLIPS, int(span / CLIP_SECONDS))
    if count < 1:
        raise RuntimeError(f'demasiado corto ({duration:.1f} s)')
    step = (span - CLIP_SECONDS) / (count - 1) if count > 1 else 0
    return [first + step * i for i in range(count)]


def make_preview(file, target):
    starts = clip_starts(duration_of(file))
    # "-ss" antes de "-i": salta directo a cada punto, sin recorrer el video entero.
    inputs = []
    for start in starts:
        inputs += ['-ss', f'{start:.3f}', '-t', str(CLIP_SECONDS), '-i', str(file)]
    clips = ';'.join(f'[{i}:v:0]scale={WIDTH}:-2,setsar=1,fps={FPS}[v{i}]' for i in range(len(starts)))
    joined = ''.join(f'[v{i}]' for i in range(len(starts)))

    part = target.with_suffix('.part.mp4')  # nunca queda un preview a medias con el nombre final
    try:
        result = run(['ffmpeg', '-hide_banner', '-v', 'error', '-y', *inputs,
                      '-filter_complex', f'{clips};{joined}concat=n={len(starts)}:v=1:a=0[v]',
                      '-map', '[v]', '-t', str(len(starts) * CLIP_SECONDS), '-an', '-sn', '-map_metadata', '-1',
                      '-c:v', 'libx264', '-preset', 'slow', '-crf', str(CRF),
                      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(part)])
        if result.returncode:
            raise RuntimeError(result.stderr.strip()[-300:] or 'ffmpeg ha fallado')
        if DAMAGED.search(result.stderr):
            raise RuntimeError('el video esta incompleto o danado')
        seconds = duration_of(part)
        if seconds < len(starts) * CLIP_SECONDS - 0.5:
            raise RuntimeError(f'el preview ha salido corto ({seconds:.1f} s): el video puede estar incompleto')
        part.replace(target)
    finally:
        part.unlink(missing_ok=True)
    return len(starts), seconds


def main():
    parser = argparse.ArgumentParser(description='Genera los previews de los videos de una carpeta.')
    parser.add_argument('--input', type=Path, default=INPUT)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--only', nargs='+', metavar='CODIGO', help='solo estos codigos')
    parser.add_argument('--overwrite', action='store_true', help='rehace los que ya existen')
    args = parser.parse_args()

    missing = [tool for tool in ('ffmpeg', 'ffprobe') if not shutil.which(tool)]
    if missing:
        sys.exit(f'Falta {" y ".join(missing)} en el PATH. Para instalarlos: winget install Gyan.FFmpeg')
    if not args.input.exists():
        sys.exit(f'No existe {args.input}')
    args.output.mkdir(parents=True, exist_ok=True)
    only = {code.upper() for code in args.only or []}

    files = [file for file in ([args.input] if args.input.is_file() else sorted(args.input.rglob('*')))
             if file.is_file() and file.suffix.lower() in EXTENSIONS
             and args.output.resolve() not in file.resolve().parents
             and (not only or code_of(file) in only)]

    done = skipped = 0
    failed = []
    for number, file in enumerate(files, 1):
        code = code_of(file)
        target = args.output / f'{code}-preview.mp4'
        label = f'[{number}/{len(files)}] {code}'
        if target.exists() and not args.overwrite:
            skipped += 1
            continue
        try:
            count, seconds = make_preview(file, target)
        except (RuntimeError, OSError) as error:
            failed.append(code)
            print(f'{label}: ERROR, {error}', flush=True)
            continue
        done += 1
        print(f'{label}: {count} extractos, {seconds:.1f} s, {target.stat().st_size / 1e6:.2f} MB', flush=True)

    print(f'\nListo: {done} creados, {skipped} ya existian, {len(failed)} con error'
          + (f' ({", ".join(failed)})' if failed else ''))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
