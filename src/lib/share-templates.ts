import type { Locale } from "@/i18n";

export type ShareCopyType = "moments" | "dm" | "interview";

export function buildShareCopy(
  type: ShareCopyType,
  locale: Locale,
  vars: {
    productDirection: string;
    targetUsers: string;
    coreProblem: string;
    surveyUrl: string;
    userScenario?: string;
  }
): string {
  const {
    productDirection,
    targetUsers,
    coreProblem,
    surveyUrl,
    userScenario = targetUsers,
  } = vars;

  if (locale === "en") {
    if (type === "moments") {
      return `I'm validating a small product idea and looking for a few real users to fill out a 3-minute survey.

Topic: ${productDirection}

If you're ${targetUsers}, or you've recently faced ${coreProblem}, I'd really appreciate your help.
This isn't an ad or a launch — I just want to confirm demand exists before I start building.

Survey link:
${surveyUrl}

Thanks! You can leave contact info at the end if you're open to a quick chat.`;
    }
    if (type === "dm") {
      return `Hi — I'm validating a product idea related to ${userScenario}.

I thought you might have run into ${coreProblem}, and I'd love if you could take a 3-minute survey.
I haven't started building yet — just checking whether the need is real.

Survey link:
${surveyUrl}

Thanks — happy to share results and MVP direction if helpful.`;
    }
    return `I'm validating an idea about ${productDirection} and looking for 3–5 people for 15-minute interviews.

If you've recently faced ${coreProblem}, I'd love to hear your real experience.
Not selling anything — just figuring out if this problem is worth solving.

Reply if you're willing — I'll send a few questions.`;
  }

  if (type === "moments") {
    return `我最近在验证一个小产品想法，想找几位真实用户帮忙填一份 3 分钟问卷。

方向是：${productDirection}

如果你是 ${targetUsers}，或者最近遇到过 ${coreProblem}，欢迎帮我填一下。
这不是广告，也不是正式产品，只是想在动手开发前确认需求是否真实存在。

问卷链接：
${surveyUrl}

感谢！如果你愿意进一步聊聊，也可以在问卷最后留下联系方式。`;
  }

  if (type === "dm") {
    return `你好，我最近在验证一个产品想法，和 ${userScenario} 有关。

我注意到你可能也遇到过 ${coreProblem}，想请你帮忙填一份 3 分钟问卷。
我现在还没开始正式开发，主要是想先确认这个需求是不是真的存在，避免闭门造车。

问卷链接：
${surveyUrl}

感谢，如果你愿意，我也可以后续把结果和 MVP 发你看看。`;
  }

  return `我正在验证一个关于 ${productDirection} 的产品想法，想找 3 到 5 位真实用户做 15 分钟访谈。

如果你最近遇到过 ${coreProblem}，我很想听听你的真实经历。
现在还不是卖产品，只是想先弄清楚问题是否值得解决。

愿意的话可以回复我，我发你几个问题。`;
}

export function getShareCopyLabel(type: ShareCopyType, locale: Locale): string {
  const labels: Record<Locale, Record<ShareCopyType, string>> = {
    en: {
      moments: "Moments / community",
      dm: "Direct message",
      interview: "Interview invite",
    },
    zh: {
      moments: "朋友圈 / 社群",
      dm: "私信",
      interview: "访谈邀请",
    },
  };
  return labels[locale][type];
}
