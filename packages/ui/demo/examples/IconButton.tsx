import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { IconButton } from '@lohu/ui'

export default function IconButtonExample() {
  const [page, setPage] = useState(1)

  return (
    <div className="demo-stack">
      <div className="demo-row">
        <IconButton label="上一页" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
          <ChevronLeft aria-hidden="true" />
        </IconButton>
        <output>第 {page} 页，共 3 页</output>
        <IconButton label="下一页" variant="outline" disabled={page === 3} onClick={() => setPage(page + 1)}>
          <ChevronRight aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  )
}
