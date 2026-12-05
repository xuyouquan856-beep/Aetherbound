import { type Page } from "@playwright/test";

export async function appearanceTab(page: Page, name: "常用" | "排版" | "字体" | "更多") {
  await page.getByRole("complementary",{name:"阅读外观",exact:true}).getByRole("tab",{name,exact:true}).click();
}
export async function chooseReaderOption(page: Page, name: string, label: string) {
  await page.getByRole("combobox",{name,exact:true}).click();
  await page.getByRole("option",{name:label,exact:true}).click();
}
export async function openReaderTool(page: Page, name: string) {
  const more=page.getByRole("button",{name:"更多阅读工具",exact:true});
  if(!await more.isVisible())await page.getByRole("button",{name:"阅读工具",exact:true}).click();
  await more.click();
  await page.getByRole("menuitem",{name,exact:true}).click();
}
export async function navigationTab(page: Page, name: "目录" | "插图" | "书签" | "批注" | "搜索") {
  const tabs=page.getByRole("tablist",{name:"阅读导航页签",exact:true});
  if(!await tabs.isVisible()){
    const button=page.getByRole("button",{name:"阅读导航",exact:true});
    if(!await button.isVisible())await page.getByRole("button",{name:"阅读工具",exact:true}).click();
    await button.click();
  }
  await tabs.getByRole("tab",{name,exact:true}).click();
}
