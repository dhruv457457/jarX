const sampleTokens = [
  {
    "symbol": "AIOZ",
    "address": "0x626E8036dEB333b408Be468F951bdB42433cBF18",
    "selected": false,
    "count": 3
  },
  {
    "symbol": "AUTOS",
    "address": "0xf477AC7719e2e659001455cDDA0cc8f3aD10b604",
    "selected": false,
    "count": 1
  },
  {
    "symbol": "CON",
    "address": "0x7ad1A8Fc42Ac150B04dED5825D21a0C90b6d28D8",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "DRV",
    "address": "0xB1D1eae60EEA9525032a6DCb4c1CE336a1dE71BE",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "GTA6",
    "address": "0xB75496A61411C1C8F73d12f5b0C04E962684DE96",
    "selected": false,
    "count": 6
  },
  {
    "symbol": "HOT",
    "address": "0x6c6EE5e31d828De241282B9606C8e98Ea48526E2",
    "selected": false,
    "count": 1
  },
  {
    "symbol": "HTX",
    "address": "0x61EC85aB89377db65762E234C946b5c25A56E99e",
    "selected": false,
    "count": 1
  },
  {
    "symbol": "JCT",
    "address": "0xC477B6dfd26EC2460b3b92de18837Fd476Ea7549",
    "selected": true,
    "count": 3
  },
  {
    "symbol": "KITE",
    "address": "0x118B70dF4F06Fa5678E7d543e6066e028C8ea0c0",
    "selected": false,
    "count": 1
  },
  {
    "symbol": "LINEA",
    "address": "0x1789e0043623282D5DCc7F213d703C6D8BAfBB04",
    "selected": false,
    "count": 2
  },
  {
    "symbol": "MOG",
    "address": "0xaaeE1A9723aaDB7afA2810263653A34bA2C21C7a",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "NEX",
    "address": "0xf57D49646621F563b0B905aFc8336923AC569Ec5",
    "selected": false,
    "count": 1
  },
  {
    "symbol": "PEPE",
    "address": "0x6982508145454Ce325dDbE47a25d4ec3d2311933",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "QNT",
    "address": "0x4a220E6096B25EADb88358cb44068A3248254675",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "SHIB",
    "address": "0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE",
    "selected": false,
    "count": 1
  },
  {
    "symbol": "SYRUP",
    "address": "0x643C4E15d7d62Ad0aBeC4a9BD4b001aA3Ef52d66",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "UNI",
    "address": "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "UPEG",
    "address": "0x44b28991B167582F18BA0259e0173176ca125505",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "USDC",
    "address": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    "selected": true,
    "count": 10
  },
  {
    "symbol": "USDG",
    "address": "0xe343167631d89B6Ffc58B88d6b7fB0228795491D",
    "selected": true,
    "count": 1
  },
  {
    "symbol": "USDT",
    "address": "0xdAC17F958D2ee523a2206206994597C13D831ec7",
    "selected": true,
    "count": 7
  },
  {
    "symbol": "WETH",
    "address": "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    "selected": true,
    "count": 2
  },
  {
    "symbol": "XPR",
    "address": "0xD7EFB00d12C2c13131FD319336Fdf952525dA2af",
    "selected": true,
    "count": 2
  }
];

const sampleDeposits = [
  {
    "symbol": "USDT",
    "amount": "101.382464",
    "included": true,
    "tx": "0xdda2cfe0ac96f232132730f4e912b285b5c60cd58da71eb0397ccbe8e8158ab2",
    "log": 574
  },
  {
    "symbol": "GTA6",
    "amount": "24.452344149630667312",
    "included": false,
    "tx": "0xe1cbb1bd734f14dda1bc0b6036a655381e5959c5a9fd9917a76af3e569316227",
    "log": 422
  },
  {
    "symbol": "USDG",
    "amount": "0.075300",
    "included": true,
    "tx": "0xca1bb221e62c8e4fb79620561c411bd9c2c2ddf893291d1a977af9970478281b",
    "log": 529
  },
  {
    "symbol": "GTA6",
    "amount": "30.321520348242482091",
    "included": false,
    "tx": "0x5dfac0614230aec39704a6ffe6c75a17d062d83e534426e0508d573b94d4873c",
    "log": 491
  },
  {
    "symbol": "JCT",
    "amount": "6.844726558456064144",
    "included": true,
    "tx": "0xee70e1c7dfd371720c5f9c4fae43932f068f72670855af6320e0dce07913186d",
    "log": 550
  },
  {
    "symbol": "GTA6",
    "amount": "20.767794590646734273",
    "included": false,
    "tx": "0xe74330f6f5924c6869c3177547afd539b4dc9c31cd01a06e064d0cb10f1606a1",
    "log": 776
  },
  {
    "symbol": "UPEG",
    "amount": "0.016900161812943053",
    "included": true,
    "tx": "0x5356a4c0963250047ce7d21e0c3c6824e9f251cb5c88416cc3c1daf33dbf103a",
    "log": 598
  },
  {
    "symbol": "USDT",
    "amount": "1.052897",
    "included": true,
    "tx": "0xa205d6a832502108262aa9c29d6de461b8997d7aac25702fca6ac756cfc45cb1",
    "log": 731
  },
  {
    "symbol": "HOT",
    "amount": "1719.572520832940921770",
    "included": false,
    "tx": "0xf18e96af59273f4dd19e5274383ebf3958c19063a274e93c02aac26662b124dd",
    "log": 439
  },
  {
    "symbol": "MOG",
    "amount": "2117714.425636063141373277",
    "included": true,
    "tx": "0x38503e0d966095c67c44e16af80964e323c0ca7f8ecf175da9dab68f7451c75e",
    "log": 1178
  },
  {
    "symbol": "USDC",
    "amount": "0.022032",
    "included": true,
    "tx": "0x7b358535753dae610a1f92c95bd9533b823ce7f33b103eb95e00617a26db1b2a",
    "log": 1165
  },
  {
    "symbol": "NEX",
    "amount": "77384.938088883854358523",
    "included": false,
    "tx": "0x76653132b0e37b9f9150dce8175becbd5344f6cd30389d4aa62047441a22d1b3",
    "log": 1101
  },
  {
    "symbol": "DRV",
    "amount": "0.528134732499209874",
    "included": true,
    "tx": "0x04f970b2ff1940f66b443a3d90709e119ed11334d36c3397cb0ed8a6959952c5",
    "log": 633
  },
  {
    "symbol": "XPR",
    "amount": "249.6029",
    "included": true,
    "tx": "0xd9e6ca6648ffaca01cf7577872233243829ed8d95a91c355caf964bef0de8511",
    "log": 1065
  },
  {
    "symbol": "AUTOS",
    "amount": "379.790405413585038421",
    "included": false,
    "tx": "0x157d79fae5309c6064d9d8fa2457337501e2bbb94c16f3f3bc905f10ec4d247d",
    "log": 1322
  },
  {
    "symbol": "WETH",
    "amount": "0.000019105797289715",
    "included": true,
    "tx": "0xe36044b27fcde66c98129e39768e4c5ded9a8c233b4dc23164fc75260b75c577",
    "log": 557
  },
  {
    "symbol": "USDT",
    "amount": "0.058521",
    "included": true,
    "tx": "0xe66463f39b52baa0b67b0f7493e4c642f0322dd8b5f7c7c6134aa0e2395cfb13",
    "log": 1829
  },
  {
    "symbol": "JCT",
    "amount": "2.007942358961799806",
    "included": true,
    "tx": "0xb84954f0a6b9bffb0ab87bd0f0a1fff35a4394ec62b756d25550923d9317fada",
    "log": 1477
  },
  {
    "symbol": "JCT",
    "amount": "23.045219925348138925",
    "included": true,
    "tx": "0xd2ac9a48f6bd53840c8b750f21d75798da832846caa1475dac031532013c7a70",
    "log": 365
  },
  {
    "symbol": "GTA6",
    "amount": "9.928362052164880836",
    "included": false,
    "tx": "0x4652bda42d9a533284f4e9af6f2527e4560960030407d8e08bd5bc46c2563dd7",
    "log": 1334
  },
  {
    "symbol": "USDC",
    "amount": "0.214360",
    "included": true,
    "tx": "0xf69931f534761f6e33b28a845c401ce739ba274fb49ba48cd3abf460edc465a3",
    "log": 510
  },
  {
    "symbol": "USDT",
    "amount": "5.605510",
    "included": true,
    "tx": "0x6b717ddfab31db485e3e561025b2ddc0ffb9dce10cb5bad51141133d6feac055",
    "log": 1272
  },
  {
    "symbol": "USDC",
    "amount": "0.352586",
    "included": true,
    "tx": "0x6d13597932adb016f38d0ef2f68b4ce202e650f5d0d1985ad2294f0d98d4901e",
    "log": 563
  },
  {
    "symbol": "LINEA",
    "amount": "379.183340641617742368",
    "included": false,
    "tx": "0xfd2ef213028df30464907145703c89f4aad4bb93dd5b8d0c293b1871010819c0",
    "log": 1353
  },
  {
    "symbol": "AIOZ",
    "amount": "0.090490087692841017",
    "included": false,
    "tx": "0xc227dcad237e11b0fcd6e7c46a5d571fcdab73b8cfae121de1f068e17e4538ae",
    "log": 1641
  },
  {
    "symbol": "AIOZ",
    "amount": "9.016612441194473245",
    "included": false,
    "tx": "0x11fa5529aa315c1eb4e83647d850917bd85a1d176394b7c7773879ac18aefa98",
    "log": 1012
  },
  {
    "symbol": "AIOZ",
    "amount": "0.090240636353133993",
    "included": false,
    "tx": "0xace63cd4601208fa6b966b76d0b1cb39e2eca9049f6e46623f0add93e562abe6",
    "log": 1214
  },
  {
    "symbol": "USDT",
    "amount": "55.241326",
    "included": true,
    "tx": "0xfb5fe45c054baac01c61c28aadad5045182ba7d744509740487b8dcae5cec3ac",
    "log": 386
  },
  {
    "symbol": "HTX",
    "amount": "43639.551253842177404956",
    "included": false,
    "tx": "0x83134bc20843e5f6f84ea92174101141fb33ee299aab2cb49237e97f2a845f8c",
    "log": 232
  },
  {
    "symbol": "KITE",
    "amount": "0.274610482320783795",
    "included": false,
    "tx": "0x5c6240fe847f9ef59383a5656e98dc3668c1e973f0927c980cf2d66ee8eca9b9",
    "log": 838
  },
  {
    "symbol": "GTA6",
    "amount": "138.352546686457424484",
    "included": false,
    "tx": "0xf5bbce3627337c4831b332fb491258babd31b3a09917245fe7cbc4752492e524",
    "log": 690
  },
  {
    "symbol": "PEPE",
    "amount": "47042.436149260892832186",
    "included": true,
    "tx": "0x2c907a62186be5936507de98359b7390dc043b979501c998be1263b4e562f14b",
    "log": 1960
  },
  {
    "symbol": "USDC",
    "amount": "0.849145",
    "included": true,
    "tx": "0x3173824b1850ef1473ff9d1e235f3ba7bcc5fdb34c2f93358c202c74acd6bfc9",
    "log": 1316
  },
  {
    "symbol": "USDC",
    "amount": "0.201388",
    "included": true,
    "tx": "0x631537ad5eb371ffce15d4d851138e53cf5a111bedf6f32a67ba5736488c1969",
    "log": 614
  },
  {
    "symbol": "CON",
    "amount": "7.471265457780875175",
    "included": true,
    "tx": "0x8748c50a01883eedc6f41c16578f9f2d6a7ce30654f84856bab9ea515de55f32",
    "log": 421
  },
  {
    "symbol": "USDC",
    "amount": "0.040135",
    "included": true,
    "tx": "0xe09dc9b0ec3ef9884ce410e58f4798067dbe7cd24eb46903069a71f93ad39bd3",
    "log": 355
  },
  {
    "symbol": "USDC",
    "amount": "0.008736",
    "included": true,
    "tx": "0x0347111d84f47de155721e4d9af78fe266b7442354b65caf1aa36fcb9589f6f3",
    "log": 883
  },
  {
    "symbol": "USDC",
    "amount": "0.365254",
    "included": true,
    "tx": "0x685cabaa91cf3a9f9efc331a89bc7eadcce09ffc082ad1233c3b143e86c36f68",
    "log": 1215
  },
  {
    "symbol": "LINEA",
    "amount": "359.738418965869702216",
    "included": false,
    "tx": "0x63926720dec14d7f6185d3296057d7725b2832ccecb2c7ffa7939417212cfda5",
    "log": 583
  },
  {
    "symbol": "SHIB",
    "amount": "1811.510148643323695288",
    "included": false,
    "tx": "0xc1bf851bb07617b9594e9a44d60ffcd59adb700e7deda5c93a57adec1e745dd9",
    "log": 844
  },
  {
    "symbol": "WETH",
    "amount": "0.000052555044763239",
    "included": true,
    "tx": "0xa97bfb76be2468300da72fcf4dce1bf76e437e04607269a3237d65ce00c4350f",
    "log": 1039
  },
  {
    "symbol": "QNT",
    "amount": "0.000807441511173945",
    "included": true,
    "tx": "0x2922f2f9e24a84eb48134c2fa51e9fd928725d340e893924cccf87480117f412",
    "log": 850
  },
  {
    "symbol": "SYRUP",
    "amount": "14.582869057694446644",
    "included": true,
    "tx": "0xc02dcca195cc4551d73da8e44376c6124d9724b70a47e4c547cb7d455e2c3a9c",
    "log": 567
  },
  {
    "symbol": "USDC",
    "amount": "0.059109",
    "included": true,
    "tx": "0xb3aee34930a1f79c330218a6653878959eb1d05cd3a9f26d444c9985c4392a7a",
    "log": 426
  },
  {
    "symbol": "USDC",
    "amount": "2.413229",
    "included": true,
    "tx": "0xc03022085cf4cdd0a4bf6e4036e1a7973e736e1acb3d1670d7a85359cd2c1373",
    "log": 695
  },
  {
    "symbol": "USDT",
    "amount": "1.791863",
    "included": true,
    "tx": "0x46321972c9fcd6444e09e0813fc881bd45eac4b6446c70ad34742633dbbf96ec",
    "log": 927
  },
  {
    "symbol": "USDT",
    "amount": "1.361116",
    "included": true,
    "tx": "0x722a493bd3e5c20df05bc24dc29f65b016e22396556a5901be155093c741a463",
    "log": 358
  },
  {
    "symbol": "GTA6",
    "amount": "72.108223413155586764",
    "included": false,
    "tx": "0x48b4c2467675f8d7614c5557f9978c7ed731d1c523ed9bb81a752d3b18af2cad",
    "log": 812
  },
  {
    "symbol": "XPR",
    "amount": "2410.9633",
    "included": true,
    "tx": "0x55b03695ed7741d0863ad4372a811070e30263068e8d1c4920ba958037d24e8d",
    "log": 1012
  },
  {
    "symbol": "UNI",
    "amount": "0.011807864702767935",
    "included": true,
    "tx": "0x089d87e2c5750c5c791a5b872370f52f45dd542370870eeb7d939117155258c8",
    "log": 783
  }
];
