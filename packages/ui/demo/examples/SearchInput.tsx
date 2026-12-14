import { SearchInput } from '#components/search-input'

export default function SearchInputExample() {
  return (
    <div className="demo-stack">
      <SearchInput aria-label="默认搜索框" placeholder="搜索" />
      <SearchInput aria-label="已填写的搜索框" defaultValue="关键词" />
      <SearchInput aria-label="禁用搜索框" placeholder="已禁用" disabled />
    </div>
  )
}
