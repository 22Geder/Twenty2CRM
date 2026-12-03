import { BrandLoader } from "@/components/brand-loader"

export default function DashboardLoading() {
  return (
    <div className="min-h-[75vh] w-full flex items-center justify-center">
      <BrandLoader
        size="lg"
        fullScreen
        title="22JOBS — גיוס ומערכות כוח אדם"
      />
    </div>
  )
}
