import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Upload, Sparkles, FileText } from 'lucide-react'
import { projectService } from '@/services/projects'
import { PageHeader } from '@/components/common/PageHeader'
import { GlassCard } from '@/components/common/GlassCard'

/** Fix garbled Chinese filenames from multipart upload on Windows */
function fixFileName(name: string): string {
  try {
    // Convert back to Latin-1 bytes, then decode as UTF-8
    const bytes = new Uint8Array([...name].map(c => c.charCodeAt(0) & 0xff))
    const decoded = new TextDecoder('utf-8').decode(bytes)
    // If it contains CJK characters, the recovery worked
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
        eyebrow="Step 0 · Import"
        title="新建视觉小说项目"
        subtitle="上传 UTF-8 或 GB18030 小说 txt 文件，自动完成编码修复与轻小说卷章切分"
        icon={<Sparkles className="w-5 h-5" />}
      />

      <GlassCard hover={false} className="p-6 space-y-6">
        {/* File Upload */}
        <div>
          <label className="block text-sm font-medium text-deep-purple mb-2">选择小说文件</label>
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
            className={`border-2 border-dashed rounded-2xl p-10 text-center transition-colors bg-card shadow-card cursor-pointer ${
              dragging
                ? 'border-primary bg-sakura/10'
                : 'border-primary/40 hover:border-primary'
            }`}
          >
            <Upload className="w-10 h-10 mx-auto mb-3 text-primary" />
            <p className="text-sm font-medium text-deep-purple mb-1">
              {file ? '点击或拖拽替换 .txt 小说文件' : '拖拽 .txt 小说文件到此处，或点击浏览选择'}
            </p>
            <p className="text-xs text-muted-foreground mb-4">支持 UTF-8 / GBK 自动转码与章节结构识别</p>
            <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-primary/40 bg-sakura/15 text-deep-purple text-xs font-semibold hover:bg-sakura/25">
              <FileText className="w-3.5 h-3.5" />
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
            <div className="mt-2 px-3 py-2 rounded-xl bg-sakura/10 border border-primary/25 text-sm flex items-center justify-between">
              <span className="text-deep-purple font-medium truncate">{fixFileName(file.name)}</span>
              <span className="text-muted-foreground ml-2 shrink-0">({(file.size / 1024).toFixed(0)} KB)</span>
            </div>
          )}
        </div>

        {/* Project Title */}
        <div>
          <label className="block text-sm font-medium text-deep-purple mb-2">项目名称</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="默认使用文件名"
            className="w-full px-4 py-2.5 bg-card border border-border rounded-xl placeholder:text-muted-foreground/55 focus:ring-2 focus:ring-ring focus:outline-none"
          />
        </div>

        {/* Error */}
        {error && (
          <div className="px-4 py-3 rounded-xl bg-destructive/10 border border-destructive/20 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* Submit */}
        <button
          onClick={handleCreate}
          disabled={!file || isCreating}
          className="w-full px-6 py-3 bg-gradient-to-r from-primary to-sakura-dark text-white rounded-xl font-semibold transition-all hover:shadow-lg text-base cursor-pointer disabled:cursor-not-allowed disabled:from-muted disabled:to-muted disabled:text-muted-foreground disabled:border disabled:border-border disabled:shadow-none"
        >
          {isCreating ? '创建中...' : !file ? '请先选择 .txt 小说文件' : '创建项目并导入'}
        </button>
      </GlassCard>
    </div>
  )
}
