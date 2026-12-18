// Test helper: the sidebar folds its sections (التشغيل، التوثيق والمطابقة، …) — open the section that holds a link before clicking it.
export async function clickNav(page, selector) {
  const link = page.locator(selector).first();
  await link.waitFor({ state: 'attached', timeout: 15000 });
  await link.evaluate(a => { const g = a.closest('.nav-g.fold'); if (g && !g.classList.contains('open')) g.querySelector('.nav-gh').click(); });
  await link.click();
}
