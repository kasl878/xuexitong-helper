package com.ocsport.chaoxing;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.TextView;

/** Minimal launcher activity showing module status; performs no network or device operations. */
public class MainActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TextView tv = new TextView(this);
        tv.setPadding(48, 96, 48, 48);
        tv.setGravity(Gravity.START);
        tv.setTextSize(15);
        tv.setText("学习通助手\n\n"
                + "作用域：com.chaoxing.mobile\n"
                + "内置脚本：OCS 网课助手 5.10.5 (MIT)\n\n"
                + "在 LSPosed 中启用本模块并勾选「学习通」后，重启学习通即可在 chaoxing.com 页面使用。\n"
                + "刷课/视频自动播放默认关闭；答题与考试需在 OCS 面板中手动点击开始。");
        setContentView(tv);
    }
}
