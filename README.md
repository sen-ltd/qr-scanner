# QR Scanner

[![Demo](https://img.shields.io/badge/demo-sen.ltd%2Fportfolio%2Fqr--scanner-7cc4ff)](https://sen.ltd/portfolio/qr-scanner/)

QR コード生成 & カメラスキャン。色・サイズ・誤り訂正レベルをカスタマイズ。

**Live demo**: https://sen.ltd/portfolio/qr-scanner/

![Screenshot](./assets/screenshot.png)

## 特徴

- QR code generator with customizable colors, size, error correction (L/M/Q/H)
- Camera-based QR scanner (BarcodeDetector API — Chrome/Edge)
- PNG download
- URL auto-detection with one-tap open
- Japanese / English UI
- Zero dependencies, no build step

## ローカル起動

```sh
npm run serve
```

## テスト

```sh
npm test
```

## ブラウザサポート

| 機能 | Chrome | Edge | Firefox | Safari |
|------|--------|------|---------|--------|
| QR 生成 | ✅ | ✅ | ✅ | ✅ |
| カメラスキャン | ✅ | ✅ | ❌ | ❌ |

カメラスキャンは `BarcodeDetector` API (Chrome/Edge) を使用します。未対応ブラウザでは生成機能のみ利用できます。

## ライセンス

MIT. See [LICENSE](./LICENSE).

<!-- sen-publish:links -->
## Links

- 🌐 Demo: https://sen.ltd/portfolio/qr-scanner/
- 📝 dev.to: https://dev.to/sendotltd/writing-a-qr-code-encoder-from-scratch-reed-solomon-masking-and-all-4815
<!-- /sen-publish:links -->
