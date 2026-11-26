
import Link from "next/link";

const menuItems = [
  { name: "Dashboard", path: "/", icon: "📊" },
  { name: "Expenses", path: "/expenses", icon: "💰" },
  { name: "Budgets", path: "/budgets", icon: "🎯" },
  { name: "Reports", path: "/reports", icon: "📈" },
  { name: "AI Assistant", path: "/assistant", icon: "🤖" },
];

export default function Sidebar() {
  return (
    <aside className="fixed left-0 top-0 h-screen w-64 bg-slate-900 p-6 text-white">
      <h1 className="mb-10 text-2xl font-bold">
        ExpenseAI
      </h1>

      <nav className="space-y-3">
        {menuItems.map((item) => (
          <Link
            key={item.path}
            href={item.path}
            className="block rounded-lg p-3 text-gray-300 transition hover:bg-blue-600 hover:text-white"
          >
            <span className="mr-3">{item.icon}</span>
            {item.name}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
