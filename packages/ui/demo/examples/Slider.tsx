import { Slider } from '#components/slider'

export default function SliderExample() {
  return (
    <div className="demo-stack">
      <span className="demo-caption">单值</span>
      <Slider defaultValue={40} getAriaLabel={() => '单值滑块'} />
      <span className="demo-caption">范围</span>
      <Slider
        defaultValue={[20, 75]}
        minStepsBetweenValues={1}
        getAriaLabel={(index) => (index === 0 ? '范围下限' : '范围上限')}
      />
      <span className="demo-caption">禁用</span>
      <Slider defaultValue={60} getAriaLabel={() => '禁用滑块'} disabled />
    </div>
  )
}
