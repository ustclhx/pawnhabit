import { PLAN_FEATURES, PLAN_NOTE, PLANS } from './plans.ts'

/** 只读价格表：随 HTML 直接输出，没有购买按钮。手机上缩小字号与间距，三档价格一屏看全 */
export function PlanTable() {
  return (
    <div className="grid gap-4">
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-left text-caption sm:text-body">
          <caption className="sr-only">Planned prices and what each plan includes</caption>
          <thead>
            <tr className="border-b align-top">
              <th scope="col" className="px-2 py-3 sm:p-4 font-medium text-muted-foreground">
                Plan
              </th>
              {PLANS.map((plan) => (
                <th key={plan.key} scope="col" className="px-2 py-3 sm:p-4 font-normal">
                  <span className="block font-medium">{plan.name}</span>
                  <span className="block font-semibold text-title sm:text-heading-lg">
                    {plan.price}
                  </span>
                  <span className="block text-caption text-muted-foreground">{plan.period}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PLAN_FEATURES.map((feature) => (
              <tr key={feature.label} className="border-b last:border-b-0">
                <th scope="row" className="px-2 py-3 sm:p-4 font-medium">
                  {feature.label}
                </th>
                {PLANS.map((plan) => (
                  <td key={plan.key} className="px-2 py-3 sm:p-4 text-muted-foreground">
                    {feature[plan.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-body text-muted-foreground">{PLAN_NOTE}</p>
    </div>
  )
}
