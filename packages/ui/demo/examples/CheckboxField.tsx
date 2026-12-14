import { CheckboxField } from '#components/checkbox-field'

export default function CheckboxFieldExample() {
  return (
    <div className="demo-stack">
      <div className="demo-row">
        <CheckboxField label="默认" />
        <CheckboxField label="默认选中" defaultChecked />
      </div>
      <div className="demo-row">
        <CheckboxField label="禁用" disabled />
        <CheckboxField label="禁用且选中" defaultChecked disabled />
      </div>
    </div>
  )
}
