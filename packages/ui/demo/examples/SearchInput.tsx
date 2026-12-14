import { useState } from 'react'
import { SearchInput } from '@lohu/ui'

const places = ['杭州西湖', '千岛湖', '莫干山']

export default function SearchInputExample() {
  const [query, setQuery] = useState('')
  const matches = places.filter((place) => place.includes(query.trim()))
  return (
    <div className="demo-stack">
      <SearchInput
        aria-label="搜索目的地"
        placeholder="输入地名"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <output>{matches.join('、') || '没有匹配的目的地'}</output>
    </div>
  )
}
