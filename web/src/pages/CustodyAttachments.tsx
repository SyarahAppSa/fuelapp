// Documents of a part or a work order: part photo, invoice, receipt voucher, work order, signed hand-over.
import { useState, type FormEvent } from 'react'
import { FileText, Image as ImageIcon, Paperclip, Upload } from 'lucide-react'
import { blobUrl } from '../api'
import { useAction } from '../ui'
import { attachmentKinds, uploadAttachment } from '../custody'
import { Button, Card, EmptyState, Field } from '../ds'

export default function Attachments({ ownerType, ownerId, files, canEdit }: { ownerType: 'part' | 'workorder'; ownerId: string; files: { id: string; kind: string; fileName: string }[]; canEdit: boolean }) {
  const act = useAction()
  const [file, setFile] = useState<File | null>(null)
  const label = (k: string) => attachmentKinds.find(x => x[0] === k)?.[1] ?? k
  async function open(id: string) {
    const url = await blobUrl(`/api/attachments/${id}`)
    window.open(url, '_blank', 'noopener')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const kind = String(new FormData(e.currentTarget).get('kind'))
    if (file) act.run(() => uploadAttachment(ownerType, ownerId, kind, file), 'رُفع الملف.')
  }
  return (
    <Card title={`المرفقات (${files.length})`} icon={Paperclip}>
      {act.banner}
      {files.length === 0 ? <EmptyState icon={Paperclip} title="لا توجد مرفقات." /> : <div className="afiles">
        {files.map(f => <button key={f.id} type="button" className="afile" onClick={() => open(f.id).catch(() => undefined)}>
          <span className="afile-ic">{/\.(jpe?g|png|webp|heic)$/i.test(f.fileName) ? <ImageIcon size={18} aria-hidden /> : <FileText size={18} aria-hidden />}</span>
          <span><b>{label(f.kind)}</b>{f.fileName && <span className="sub">{f.fileName}</span>}</span></button>)}
      </div>}
      {canEdit && <form className="adm-form adm-upload noprint" onSubmit={send}>
        <div className="adm-grid">
          <Field label="نوع المستند"><select name="kind">{attachmentKinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="الملف" hint="صورة أو PDF حتى 10 ميجابايت"><input type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" onChange={e => setFile(e.target.files?.[0] ?? null)} required /></Field>
        </div>
        <div className="adm-actions"><Button type="submit" variant="ghost" icon={Upload} loading={act.busy} disabled={!file}>رفع</Button></div>
      </form>}
    </Card>
  )
}
