import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
// 运行服务与一次性导入工具共用相同的主密钥和密文布局。
export function configCipher(key: Buffer) {
  if (key.length !== 32) throw Error("主密钥长度异常");
  // 使用独立随机数和认证标签加密配置。
  function seal(value: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }
  // 验证密文完整性后读取内容。
  function open(value: string) {
    const data = Buffer.from(value, "base64"),
      cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([
      cipher.update(data.subarray(28)),
      cipher.final(),
    ]).toString("utf8");
  }
  return { seal, open };
}
