#include "complex.h"
#include "windows_text.h"
#include <exception>
#include <string>

namespace {
constexpr int Input = 100, Hint = 101, Backspace = 102, Heading = 103;
constexpr int FirstKey = 200, Clear = 217, Equals = 219;
constexpr const wchar_t* keys[] = {
    L"7", L"8", L"9", L"÷", L"(",
    L"4", L"5", L"6", L"×", L")",
    L"1", L"2", L"3", L"−", L"i",
    L"0", L".", L"清空", L"+", L"="
};
constexpr auto instructions = L"按 Enter 计算，按 Esc 清空。虚数单位用 i 表示。";

struct CalculatorWindow {
    HWND edit = nullptr, hint = nullptr, heading = nullptr;
    HFONT font = nullptr;
    int dpi = 96;
    bool resultShown = false, hasError = false;

    int px(int n) const { return MulDiv(n, dpi, 96); }

    bool create(HWND parent) {
        NONCLIENTMETRICSW metrics{};
        metrics.cbSize = sizeof(metrics);
        if (SystemParametersInfoW(SPI_GETNONCLIENTMETRICS, sizeof(metrics), &metrics, 0)) {
            metrics.lfMessageFont.lfHeight = -px(17);
            font = CreateFontIndirectW(&metrics.lfMessageFont);
        }
        auto control = [&](const wchar_t* type, const wchar_t* label, int id,
                           DWORD style, int x, int y, int width, int height) {
            HWND child = CreateWindowExW(id == Input ? WS_EX_CLIENTEDGE : 0, type, label,
                WS_CHILD | WS_VISIBLE | style, px(x), px(y), px(width), px(height),
                parent, reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), GetModuleHandleW(nullptr), nullptr);
            if (child && font) SendMessageW(child, WM_SETFONT, reinterpret_cast<WPARAM>(font), TRUE);
            return child;
        };
        heading = control(L"STATIC", L"输入算式", Heading, SS_ENDELLIPSIS | SS_NOPREFIX, 16, 12, 388, 24);
        edit = control(L"EDIT", L"(1+2i)*(3-4i)", Input, WS_TABSTOP | ES_AUTOHSCROLL, 16, 42, 309, 34);
        hint = control(L"STATIC", instructions, Hint, SS_NOPREFIX, 16, 85, 388, 48);
        if (!edit || !heading || !hint ||
            !control(L"BUTTON", L"退格", Backspace, WS_TABSTOP, 332, 42, 72, 34)) return false;
        for (int k = 0; k < 20; ++k) {
            DWORD style = WS_TABSTOP | (FirstKey + k == Equals ? BS_DEFPUSHBUTTON : BS_PUSHBUTTON);
            if (!control(L"BUTTON", keys[k], FirstKey + k, style,
                         16 + (k % 5) * 79, 137 + (k / 5) * 47, 72, 40)) return false;
        }
        SendMessageW(edit, EM_SETSEL, 0, -1);
        return true;
    }

    void onChange() {
        if (!resultShown && !hasError) return;
        resultShown = hasError = false;
        SetWindowTextW(heading, L"输入算式");
        SetWindowTextW(hint, instructions);
    }

    std::wstring text() const {
        std::wstring value(GetWindowTextLengthW(edit) + 1, L'\0');
        value.resize(GetWindowTextW(edit, value.data(), static_cast<int>(value.size())));
        return value;
    }

    void evaluate() {
        if (resultShown) return;
        std::wstring expression = text();
        try {
            auto answer = toWide(formatComplex(calculate(toUtf8(expression))));
            SetWindowTextW(edit, answer.c_str());
            resultShown = true;
            hasError = false;
            SetWindowTextW(heading, (expression + L" =").c_str());
            SetWindowTextW(hint, L"结果已选中。按 Ctrl+C 复制，按运算符继续。");
            SendMessageW(edit, EM_SETSEL, 0, -1);
        } catch (const std::exception& e) {
            hasError = true;
            SetWindowTextW(hint, toWide(e.what()).c_str());
        }
    }

    void insert(wchar_t c) {
        std::wstring value(1, c);
        // 对完整结果继续运算时，先加括号，避免只乘到虚部。
        if (resultShown && (c == L'+' || c == L'-' || c == L'*' || c == L'/')) {
            DWORD start = 0, end = 0;
            SendMessageW(edit, EM_GETSEL, reinterpret_cast<WPARAM>(&start), reinterpret_cast<LPARAM>(&end));
            if (start == 0 && end == static_cast<DWORD>(GetWindowTextLengthW(edit)))
                value = L"(" + text() + L")" + c;
        }
        SendMessageW(edit, EM_REPLACESEL, TRUE, reinterpret_cast<LPARAM>(value.c_str()));
    }

    void press(int id) {
        SetFocus(edit);
        if (id == Clear) {
            SetWindowTextW(edit, L"");
            onChange();
        } else if (id == Backspace) {
            SendMessageW(edit, WM_CHAR, VK_BACK, 0);
        } else if (id == Equals) {
            evaluate();
        } else {
            wchar_t key = keys[id - FirstKey][0];
            insert(key == L'÷' ? L'/' : key == L'×' ? L'*' : key == L'−' ? L'-' : key);
        }
    }
};

LRESULT CALLBACK windowProc(HWND window, UINT msg, WPARAM wp, LPARAM lp) {
    auto* ui = reinterpret_cast<CalculatorWindow*>(GetWindowLongPtrW(window, GWLP_USERDATA));
    if (msg == WM_CREATE) {
        ui = static_cast<CalculatorWindow*>(reinterpret_cast<CREATESTRUCTW*>(lp)->lpCreateParams);
        SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(ui));
        return ui->create(window) ? 0 : -1;
    }
    if (msg == WM_COMMAND && ui) {
        int id = LOWORD(wp);
        if (id == Input && HIWORD(wp) == EN_CHANGE) ui->onChange();
        if (HIWORD(wp) == BN_CLICKED && (id == Backspace || (id >= FirstKey && id <= Equals)))
            ui->press(id);
        return 0;
    }
    if (msg == WM_CTLCOLORSTATIC && ui) {
        HDC dc = reinterpret_cast<HDC>(wp);
        SetBkColor(dc, GetSysColor(COLOR_WINDOW));
        if (reinterpret_cast<HWND>(lp) == ui->hint && ui->hasError) SetTextColor(dc, RGB(172, 33, 23));
        return reinterpret_cast<LRESULT>(GetSysColorBrush(COLOR_WINDOW));
    }
    if (msg == WM_DESTROY) {
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(window, msg, wp, lp);
}
} // namespace

int desktopCalculator() {
    WNDCLASSW wc{};
    wc.lpfnWndProc = windowProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"ComplexCalculator";
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    wc.hbrBackground = GetSysColorBrush(COLOR_WINDOW);
    if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return 1;

    CalculatorWindow ui;
    HDC dc = GetDC(nullptr);
    if (dc) {
        ui.dpi = GetDeviceCaps(dc, LOGPIXELSY);
        ReleaseDC(nullptr, dc);
    }
    constexpr DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
    RECT bounds{0, 0, ui.px(420), ui.px(334)};
    AdjustWindowRect(&bounds, style, FALSE);
    HWND window = CreateWindowW(wc.lpszClassName, L"复数计算器", style, CW_USEDEFAULT, CW_USEDEFAULT,
        bounds.right - bounds.left, bounds.bottom - bounds.top, nullptr, nullptr, wc.hInstance, &ui);
    if (!window) {
        if (ui.font) DeleteObject(ui.font);
        return 1;
    }
    ShowWindow(window, SW_SHOW);
    SetFocus(ui.edit);
    MSG msg{};
    BOOL received;
    while ((received = GetMessageW(&msg, nullptr, 0, 0)) > 0) {
        if (msg.message == WM_KEYDOWN && msg.wParam == VK_ESCAPE) {
            ui.press(Clear);
        } else if (msg.message == WM_KEYDOWN && msg.wParam == VK_RETURN) {
            int id = GetDlgCtrlID(msg.hwnd);
            ui.press(id == Backspace || (id >= FirstKey && id <= Equals) ? id : Equals);
        } else if (msg.message == WM_CHAR && msg.hwnd == ui.edit && ui.resultShown &&
                   (msg.wParam == '+' || msg.wParam == '-' || msg.wParam == '*' || msg.wParam == '/')) {
            ui.insert(static_cast<wchar_t>(msg.wParam));
        } else if (!IsDialogMessageW(window, &msg)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    if (ui.font) DeleteObject(ui.font);
    return received < 0 ? 1 : 0;
}
