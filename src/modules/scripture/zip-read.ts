import { inflateRawSync } from "node:zlib"
import path from "node:path"

const EOCD_SIG = 0x06054b50
const CEN_SIG = 0x02014b50
const LOC_SIG = 0x04034b50

/**
 * Leitor ZIP mínimo (store + deflate) para extrair entradas textuais.
 * Independente de tar/unzip externos — Linux e Windows.
 */
export function listZipEntryNames(zipBytes: Buffer): string[] {
  return parseCentralDirectory(zipBytes).map((e) => e.fileName)
}

export function readZipUtf8EntryByBasename(zipBytes: Buffer, basename: string): string {
  const wanted = basename.toLowerCase()
  const entries = parseCentralDirectory(zipBytes)
  const match = entries.find((e) => path.posix.basename(e.fileName).toLowerCase() === wanted)
  if (!match) {
    throw new Error(`ZIP: entrada '${basename}' não encontrada`)
  }
  return extractEntryUtf8(zipBytes, match)
}

type CenEntry = {
  fileName: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

function parseCentralDirectory(zipBytes: Buffer): CenEntry[] {
  const eocd = findEocd(zipBytes)
  const totalEntries = zipBytes.readUInt16LE(eocd + 10)
  const cenSize = zipBytes.readUInt32LE(eocd + 12)
  const cenOffset = zipBytes.readUInt32LE(eocd + 16)
  if (cenOffset + cenSize > zipBytes.length) {
    throw new Error("ZIP: diretório central fora dos limites")
  }

  const entries: CenEntry[] = []
  let offset = cenOffset
  for (let i = 0; i < totalEntries; i++) {
    if (zipBytes.readUInt32LE(offset) !== CEN_SIG) {
      throw new Error(`ZIP: assinatura central inválida no índice ${i}`)
    }
    const compressionMethod = zipBytes.readUInt16LE(offset + 10)
    const compressedSize = zipBytes.readUInt32LE(offset + 20)
    const uncompressedSize = zipBytes.readUInt32LE(offset + 24)
    const fileNameLen = zipBytes.readUInt16LE(offset + 28)
    const extraLen = zipBytes.readUInt16LE(offset + 30)
    const commentLen = zipBytes.readUInt16LE(offset + 32)
    const localHeaderOffset = zipBytes.readUInt32LE(offset + 42)
    const fileName = zipBytes.subarray(offset + 46, offset + 46 + fileNameLen).toString("utf8")
    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    })
    offset += 46 + fileNameLen + extraLen + commentLen
  }
  return entries
}

function findEocd(zipBytes: Buffer): number {
  // EOCD tem no mínimo 22 bytes; comentário opcional no final.
  const min = 22
  if (zipBytes.length < min) throw new Error("ZIP: arquivo muito curto")
  const maxComment = 0xffff
  const start = Math.max(0, zipBytes.length - (min + maxComment))
  for (let i = zipBytes.length - min; i >= start; i--) {
    if (zipBytes.readUInt32LE(i) === EOCD_SIG) return i
  }
  throw new Error("ZIP: EOCD não encontrado")
}

function extractEntryUtf8(zipBytes: Buffer, entry: CenEntry): string {
  const loc = entry.localHeaderOffset
  if (zipBytes.readUInt32LE(loc) !== LOC_SIG) {
    throw new Error(`ZIP: cabeçalho local inválido para ${entry.fileName}`)
  }
  const fileNameLen = zipBytes.readUInt16LE(loc + 26)
  const extraLen = zipBytes.readUInt16LE(loc + 28)
  const dataStart = loc + 30 + fileNameLen + extraLen
  const dataEnd = dataStart + entry.compressedSize
  if (dataEnd > zipBytes.length) {
    throw new Error(`ZIP: dados comprimidos fora dos limites (${entry.fileName})`)
  }
  const compressed = zipBytes.subarray(dataStart, dataEnd)
  let raw: Buffer
  if (entry.compressionMethod === 0) {
    raw = Buffer.from(compressed)
  } else if (entry.compressionMethod === 8) {
    raw = inflateRawSync(compressed)
  } else {
    throw new Error(
      `ZIP: método de compressão ${entry.compressionMethod} não suportado (${entry.fileName})`,
    )
  }
  if (raw.length !== entry.uncompressedSize) {
    // Alguns ZIPs com data descriptor podem divergir; aceita se inflate ok e size > 0.
    if (raw.length === 0) {
      throw new Error(`ZIP: tamanho descomprimido inesperado para ${entry.fileName}`)
    }
  }
  return raw.toString("utf8")
}
