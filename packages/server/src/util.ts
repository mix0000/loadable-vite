export function joinURLPath(publicPath: string, filename: string): string {
  if (!publicPath) {
    return filename
  }

  const cleanFilename = filename.startsWith('/') ? filename.slice(1) : filename

  if (publicPath.endsWith('/')) {
    return `${publicPath}${cleanFilename}`
  }

  return `${publicPath}/${cleanFilename}`
}

export function readJsonFileSync<T = unknown>(
  inputFileSystem: {
    readFileSync(filePath: string, encoding?: BufferEncoding): string | Buffer
  },
  jsonFilePath: string,
): T {
  const raw = inputFileSystem.readFileSync(jsonFilePath, 'utf8')
  const text = typeof raw === 'string' ? raw : raw.toString('utf8')
  return JSON.parse(text) as T
}
