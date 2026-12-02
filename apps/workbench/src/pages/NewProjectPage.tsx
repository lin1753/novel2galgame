import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Upload, BookOpen, FileText } from 'lucide-react'
import { projectService } from '@/services/projects'
import { PageHeader } from '@/components/common/PageHeader'
import { GlassCard } from '@/components/common/GlassCard'

/** Fix garbled Chinese filenames from multipart upload on Windows */
function fixFileName(name: string): string {
  try {
    const bytes = new Uint8Array([...name].map(c => c.charCodeAt(0) & 0xff))
    const decoded = new TextDecoder('utf-8').decode(bytes)
    if (/[一-鿿]/.test(decoded)) return decoded
  } catch {}
  return name
}

export function NewProjectPage() {
  const navigate = useNavigate()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [dragging, setDragging] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const acceptFile = (f: File | null) => {
    setFile(f)
    if (f && !title) setTitle(fixFileName(f.name).replace(/\.txt$/i, ''))
  }

  const handleCreate = async () => {
    if (!file) return
    setIsCreating(true)
    setError(null)
    try {
      const displayName = fixFileName(file.name)
      const project = await projectService.create({
        title: title || displayName.replace(/\.txt$/i, ''),
      })
      await projectService.import(project.projectId, file, displayName)
      navigate(`/projects/${project.projectId}/overview`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsCreating(false)
    }
  }

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <PageHeader
        eyebrow="导入原稿"
        title="新建视觉小说企划"
        subtitle="上传 UTF-8 或 GB18030 小说 txt 文件，自动完成编码修复与轻小说卷章切分"
        icon={<BookOpen className="w-5 h-5" />}
      />

      <GlassCard variant="ink" hover={false} className="p-6 space-y-6">
        {/* File Upload */}
        <div>
          <label className="block text-sm font-semibold text-[#1E243B] mb-2">选择小说原稿文件</label>
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                fileInputRef.current?.click()
              }
            }}
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              const dropped = e.dataTransfer.files?.[0] ?? null
              if (dropped) acceptFile(dropped)
            }}
            className={`border-2 border-dashed rounded-2xl p-8 text-center transition-colors cursor-pointer ${
              dragging
                ? 'border-[#2575FC] bg-[#EBF3FF]'
                : 'border-[#93C5FD] bg-[#FAF9F5] hover:border-[#2575FC] hover:bg-[#F5F9FF]'
            }`}
          >
            <div className="flex items-center justify-center gap-3 mb-2">
              <img src="/mascots/chibi-novel.png" alt="导入小说" className="w-14 h-16 object-contain select-none" />
              <Upload className="w-7 h-7 text-[#2575FC]" />
            </div>
            <p className="text-sm font-semibold text-[#1E243B] mb-1">
              {file ? '点击或拖拽替换 .txt 小说文件' : '拖拽 .txt 小说文件到此处，或点击浏览选择'}
            </p>
            <p className="text-xs text-[#5C647D] mb-4">支持 UTF-8 / GB18030 / GBK 自动转码与章节结构识别</p>
            <span className="btn-manga-outline px-4 py-2 text-xs">
              <FileText className="w-3.5 h-3.5 text-[#2575FC]" />
              {file ? '重新选择文件' : '浏览本地 .txt 文件'}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt"
              onChange={(e) => acceptFile(e.target.files?.[0] ?? null)}
              className="hidden"
            />
          </div>
          {file && (
            <div className="mt-2.5 px-3 py-2 rounded-xl bg-[#EBF3FF] border border-[#93C5FD] text-sm flex items-center justify-between">
              <span className="text-[#1E243B] font-semibold truncate">{fixFileName(file.name)}</span>
              <span className="text-[#5C647D] ml-2 shrink-0 font-mono text-xs">({(file.size / 1024).toFixed(0)} KB)</span>
            </div>
          )}
        </div>

        {/* Project Title */}
        <div>
          <label className="block text-sm font-semibold text-[#1E243B] mb-2">企划名称</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="默认使用文件名"
            className="input w-full px-4 py-2.5"
          />
        </div>

        {/* Error */}
        {error && (
          <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-300 text-sm text-rose-800">
            {error}
          </div>
        )}

        {/* Submit */}
        <button
          onClick={handleCreate}
          disabled={!file || isCreating}
          className="btn-manga-primary w-full justify-center px-6 py-3 text-base"
        >
          {isCreating ? '正在创建企划...' : !file ? '请先选择 .txt 小说文件' : '创建企划并导入原稿'}
        </button>
      </GlassCard>
    </div>
  )
}
