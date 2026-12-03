// 로그인 뒤 화면들(홈, M2~M7)의 공통 틀. 괄호 폴더 (main)은 주소에 나타나지 않는다: /admin/sensors 등.

import { AdminShell } from "../_components/AdminShell";

export default function MainLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
